"""A live match must survive reloads, dropped connections and people leaving,
and Quick Match must always lead to a race."""

from __future__ import annotations

import asyncio
import queue
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.identity import public_id

from .conftest import seed_puzzle
from .test_ws import BLANKS, GIVENS, SOLUTION

DIFFICULTY = "easy"
KEYS: set[str] = set()  # every key used to connect


class Conn:
    """A websocket whose reads time out, so a missing message fails the test
    instead of hanging it."""

    def __init__(self, ws: Any) -> None:
        self.ws = ws
        self._inbox: queue.Queue[dict[str, Any]] = queue.Queue()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self) -> None:
        try:
            while True:
                self._inbox.put(self.ws.receive_json())
        except Exception:  # noqa: BLE001 - closed
            return

    def send(self, t: str, **fields: Any) -> None:
        self.ws.send_json({"t": t, **fields})

    def until(self, t: str, timeout: float = 4.0) -> dict[str, Any]:
        while True:
            try:
                msg = self._inbox.get(timeout=timeout)
            except queue.Empty:
                pytest.fail(f"never received {t!r}")
            if msg["t"] == t:
                return msg

    def seen_before_pong(self) -> list[str]:
        """Everything the server had to say before answering a ping."""
        self.send("ping")
        seen: list[str] = []
        while True:
            msg = self._inbox.get(timeout=4.0)
            if msg["t"] == "pong":
                return seen
            seen.append(msg["t"])


@pytest.fixture
def client() -> Iterator[TestClient]:
    from app.main import app

    with TestClient(app) as c:
        yield c


@contextmanager
def connect(client: TestClient, who: str, match: str | None = None) -> Iterator[Conn]:
    KEYS.add(who)
    suffix = f"&match={match}" if match else ""
    with client.websocket_connect(f"/ws?key={who}&handle={who.title()}{suffix}") as ws:
        yield Conn(ws)


def start_match(a: Conn, b: Conn) -> str:
    seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
    a.send("joinQueue", difficulty=DIFFICULTY)
    b.send("joinQueue", difficulty=DIFFICULTY)
    match_id: str = a.until("matchFound")["matchId"]
    a.until("matchStart")
    b.until("matchStart")
    return match_id


def placements(over: dict[str, Any]) -> dict[str, int]:
    """Placement by the key each player connected with."""
    keys = {public_id(k): k for k in KEYS}
    return {keys[r["playerId"]]: r["placement"] for r in over["results"]}


# ------------------------------- reconnecting --------------------------------


def test_snapshot_alone_is_enough_to_rebuild_the_match(client: TestClient) -> None:
    wrong_cell, right_cell, note_cell = BLANKS
    with connect(client, "r-ann") as a, connect(client, "r-ben") as b:
        match_id = start_match(a, b)
        a.send("placeMove", cell=right_cell, value=SOLUTION[right_cell])
        a.send("placeMove", cell=wrong_cell, value=SOLUTION[wrong_cell] % 9 + 1)
        a.send("noteMove", cell=note_cell, value=7)
        a.seen_before_pong()

        with connect(client, "r-ann", match_id) as again:
            snap = again.until("stateSnapshot")

    assert snap["matchId"] == match_id
    assert snap["difficulty"] == DIFFICULTY
    assert {p["handle"] for p in snap["players"]} == {"R-Ann", "R-Ben"}
    assert snap["givens"] == GIVENS
    assert snap["you"]["cells"][right_cell] == SOLUTION[right_cell]
    assert snap["you"]["wrong"] == [wrong_cell]
    assert snap["you"]["mistakes"] == 1
    assert snap["you"]["notes"][note_cell] == [7]
    assert "solution" not in snap


def test_reconnecting_during_the_countdown_rejoins_it(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.runtime import settings

    monkeypatch.setattr(settings, "countdown_seconds", 2)
    seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
    with connect(client, "c-ann") as a, connect(client, "c-ben") as b:
        a.send("joinQueue", difficulty=DIFFICULTY)
        b.send("joinQueue", difficulty=DIFFICULTY)
        match_id = a.until("matchFound")["matchId"]
        with connect(client, "c-ann", match_id) as again:
            assert again.until("matchFound")["matchId"] == match_id
            assert again.until("matchStart")["givens"] == GIVENS


def test_a_match_that_ended_while_away_reports_its_result(client: TestClient) -> None:
    with connect(client, "m-ben") as b:
        with connect(client, "m-ann") as a:
            match_id = start_match(a, b)
        for cell in BLANKS:
            b.send("placeMove", cell=cell, value=SOLUTION[cell])
        b.until("matchOver")

        with connect(client, "m-ann", match_id) as again:
            assert again.until("stateSnapshot")["matchId"] == match_id
            assert placements(again.until("matchOver")) == {"m-ben": 1, "m-ann": 2}


def test_an_unknown_match_is_reported_as_gone(client: TestClient) -> None:
    with connect(client, "g-ann", "no-such-match") as a:
        assert a.until("error")["code"] == "match_gone"


def test_someone_elses_finished_match_is_not_replayed(client: TestClient) -> None:
    with connect(client, "p-ann") as a, connect(client, "p-ben") as b:
        match_id = start_match(a, b)
        for cell in BLANKS:
            a.send("placeMove", cell=cell, value=SOLUTION[cell])
        a.until("matchOver")
        with connect(client, "p-spy", match_id) as spy:
            assert spy.until("error")["code"] == "match_gone"


def test_an_opponent_cannot_take_your_seat(client: TestClient) -> None:
    """Opponents are told your id, so knowing it must not be enough to be you."""
    with connect(client, "s-ann") as a, connect(client, "s-ben") as b:
        seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
        a.send("joinQueue", difficulty=DIFFICULTY)
        b.send("joinQueue", difficulty=DIFFICULTY)
        found = b.until("matchFound")
        a.until("matchStart")
        assert "s-ann" not in str(found)  # her key is never sent out
        [ann_id] = [p["id"] for p in found["players"] if p["id"] != found["youId"]]

        a.send("placeMove", cell=BLANKS[0], value=SOLUTION[BLANKS[0]])
        with connect(client, ann_id, found["matchId"]) as thief:
            assert thief.until("error")["code"] == "match_gone"
            thief.send("leaveMatch")
            thief.seen_before_pong()
        assert "matchOver" not in b.seen_before_pong()


def test_a_burst_of_moves_is_paced_not_dropped(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """After a reconnect the client flushes everything played offline at once."""
    from app.runtime import settings

    monkeypatch.setattr(settings, "move_rate_limit", 5)
    with connect(client, "f-ann") as a, connect(client, "f-ben") as b:
        start_match(a, b)
        for i in range(8):
            a.send("placeMove", cell=BLANKS[0], value=i + 1)
        acks = [a.until("moveAck") for _ in range(8)]
        assert len(acks) == 8
        assert "error" not in a.seen_before_pong()


# ---------------------------------- leaving ----------------------------------


def test_leaving_forfeits_and_frees_both_players(client: TestClient) -> None:
    with connect(client, "l-ann") as a, connect(client, "l-ben") as b:
        start_match(a, b)
        # Ann is ahead on the board, but whoever leaves places last.
        a.send("placeMove", cell=BLANKS[0], value=SOLUTION[BLANKS[0]])
        a.send("leaveMatch")
        over = b.until("matchOver")
        assert placements(over) == {"l-ben": 1, "l-ann": 2}
        assert all(r["finishMs"] is None for r in over["results"])

        # Ann is told nothing more about it, and both can race again at once.
        assert "matchOver" not in a.seen_before_pong()
        start_match(a, b)


def test_leaving_during_the_countdown_ends_the_match(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.runtime import settings

    monkeypatch.setattr(settings, "countdown_seconds", 1)
    seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
    with connect(client, "d-ann") as a, connect(client, "d-ben") as b:
        a.send("joinQueue", difficulty=DIFFICULTY)
        b.send("joinQueue", difficulty=DIFFICULTY)
        a.until("matchFound")
        a.send("leaveMatch")
        assert placements(b.until("matchOver"))["d-ben"] == 1
        with pytest.raises(queue.Empty):  # the countdown must not start it anyway
            while b._inbox.get(timeout=1.5)["t"] != "matchStart":
                pass


def test_staying_away_past_the_grace_window_forfeits(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.runtime import settings

    monkeypatch.setattr(settings, "forfeit_grace_seconds", 0.2)
    with connect(client, "w-ben") as b:
        with connect(client, "w-ann") as a:
            start_match(a, b)
        assert placements(b.until("matchOver")) == {"w-ben": 1, "w-ann": 2}


def test_returning_within_the_grace_window_keeps_the_match(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.runtime import settings

    monkeypatch.setattr(settings, "forfeit_grace_seconds", 0.4)
    with connect(client, "k-ben") as b:
        with connect(client, "k-ann") as a:
            match_id = start_match(a, b)
        with connect(client, "k-ann", match_id) as again:
            again.until("stateSnapshot")
            with pytest.raises(queue.Empty):
                while b._inbox.get(timeout=0.8)["t"] != "matchOver":
                    pass
            for cell in BLANKS:
                again.send("placeMove", cell=cell, value=SOLUTION[cell])
            assert placements(b.until("matchOver"))["k-ann"] == 1


# ---------------------------------- queueing ---------------------------------


def test_requeueing_at_another_difficulty_still_finds_a_match(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.runtime import settings

    monkeypatch.setattr(settings, "bot_enabled", True)
    monkeypatch.setattr(settings, "bot_wait_seconds", 0.4)
    seed_puzzle(GIVENS, SOLUTION, difficulty="medium")
    with connect(client, "q-ann") as a:
        a.send("joinQueue", difficulty="hard")
        a.seen_before_pong()
    with connect(client, "q-ann") as a:
        a.send("joinQueue", difficulty="medium")
        assert a.until("matchFound")["difficulty"] == "medium"


def test_reloading_while_queued_keeps_the_new_place_in_the_queue(client: TestClient) -> None:
    """The old socket's late goodbye must not evict the new one from the queue."""
    seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
    with connect(client, "o-ben") as b:
        with connect(client, "o-ann") as old:
            old.send("joinQueue", difficulty=DIFFICULTY)
            old.seen_before_pong()
            fresh_cm = connect(client, "o-ann")
            fresh = fresh_cm.__enter__()
            fresh.send("joinQueue", difficulty=DIFFICULTY)
            fresh.seen_before_pong()
        try:
            b.send("joinQueue", difficulty=DIFFICULTY)
            fresh.until("matchFound")
        finally:
            fresh_cm.__exit__(None, None, None)


def test_the_newest_connection_wins_even_if_an_older_one_loads_slower(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app import store

    real, calls = store.get_or_create_user, 0

    async def first_is_slow(*args: Any) -> Any:
        nonlocal calls
        calls += 1
        if calls == 1:
            await asyncio.sleep(0.3)
        return await real(*args)

    monkeypatch.setattr(store, "get_or_create_user", first_is_slow)
    seed_puzzle(GIVENS, SOLUTION, difficulty=DIFFICULTY)
    old_cm = connect(client, "n-ann")
    old = old_cm.__enter__()
    with connect(client, "n-ann") as fresh, connect(client, "n-ben") as b:
        fresh.seen_before_pong()  # registered while the old one is still loading
        time.sleep(0.5)
        old_cm.__exit__(None, None, None)
        assert old is not fresh
        fresh.send("joinQueue", difficulty=DIFFICULTY)
        b.send("joinQueue", difficulty=DIFFICULTY)
        fresh.until("matchFound")


def test_leaving_a_room_frees_the_place(client: TestClient) -> None:
    seed_puzzle(GIVENS, SOLUTION, difficulty="medium")
    with connect(client, "z-ann") as a:
        a.send("joinRoom", code="GONE")
        a.seen_before_pong()
    with connect(client, "z-ben") as b, connect(client, "z-cat") as c:
        b.send("joinRoom", code="GONE")
        assert "matchFound" not in b.seen_before_pong()  # Ann is not there any more
        c.send("joinRoom", code="GONE")
        found = b.until("matchFound")
        assert {p["handle"] for p in found["players"]} == {"Z-Ben", "Z-Cat"}


def test_joining_a_room_leaves_the_queue(client: TestClient) -> None:
    with connect(client, "x-ann") as a, connect(client, "x-ben") as b:
        a.send("joinQueue", difficulty=DIFFICULTY)
        a.send("joinRoom", code="SWAP")
        a.seen_before_pong()
        b.send("joinQueue", difficulty=DIFFICULTY)
        assert "matchFound" not in b.seen_before_pong()


# --------------------------------- first visit -------------------------------


def test_a_new_player_connecting_twice_at_once_is_created_once() -> None:
    from app import store
    from app.db import engine, init_db, session_scope

    async def visit() -> int:
        async with session_scope() as session:
            return (await store.get_or_create_user(session, "twice", "Twice")).rating

    async def both() -> list[int]:
        await init_db()
        ratings = await asyncio.gather(*(visit() for _ in range(5)))
        await engine.dispose()
        return ratings

    assert asyncio.run(both()) == [1000] * 5
