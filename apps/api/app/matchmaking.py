"""Matchmaking: difficulty queues, room codes, and the active-match registry.

Spawns a GameAuthority per match (the match owner). In single-process MVP mode
the registry is just a dict; the scale path homes matches on authority owners by
consistent hash of matchId without changing this interface.
"""

from __future__ import annotations

import asyncio
import logging
import random
import string
from collections import OrderedDict
from dataclasses import dataclass, field

from . import store
from .authority import GameAuthority
from .config import Settings
from .connections import ConnectionManager, Player
from .schemas import Difficulty, ErrorMsg, MatchOver, PlayerPublic

log = logging.getLogger("sudoku.matchmaking")

DEFAULT_ROOM_DIFFICULTY: Difficulty = "medium"
# finished matches kept so a player who was offline at the end still gets the result
FINISHED_KEPT = 500
BOT_NAMES = ["Nova", "Echo", "Pixel", "Sage", "Kuro", "Mira", "Atlas", "Wren", "Juno", "Ace"]


def _room_code() -> str:
    return "".join(random.choices(string.ascii_uppercase + string.digits, k=4))


@dataclass
class Room:
    difficulty: Difficulty
    members: list[str] = field(default_factory=list)  # player ids


class Matchmaking:
    def __init__(self, manager: ConnectionManager, settings: Settings) -> None:
        self.manager = manager
        self.settings = settings
        self.queues: dict[str, list[str]] = {}  # difficulty -> [player_id]
        self.rooms: dict[str, Room] = {}  # by code
        self.matches: dict[str, GameAuthority] = {}
        self._lock = asyncio.Lock()
        self._finished: OrderedDict[str, tuple[GameAuthority, MatchOver]] = OrderedDict()
        # per-player timers: waiting for a bot, and waiting for a lost connection
        self._bot_timers: dict[str, asyncio.Task[None]] = {}
        self._grace_timers: dict[str, asyncio.Task[None]] = {}

    # ------------------------------ queue ------------------------------------

    async def join_queue(self, player: Player, difficulty: Difficulty) -> None:
        async with self._lock:
            if not self._available(player.id):
                return  # already racing
            self._stop_waiting(player.id)  # wait in one place at a time
            q = self.queues.setdefault(difficulty, [])
            q.append(player.id)
            ready = [pid for pid in q if self._available(pid)]
            if len(ready) >= self.settings.min_players:
                chosen = ready[: self.settings.min_players]
                for pid in chosen:
                    self._stop_waiting(pid)
                await self._spawn(difficulty, chosen)
                return

            # no human pairing yet — arm the bot fallback so Quick Match always races
            if self.settings.bot_enabled:
                self._bot_timers[player.id] = asyncio.create_task(
                    self._bot_fallback(difficulty, player.id)
                )

    def _stop_waiting(self, player_id: str) -> None:
        """Take a player out of every queue and room."""
        for q in self.queues.values():
            if player_id in q:
                q.remove(player_id)
        for code, room in list(self.rooms.items()):
            if player_id in room.members:
                room.members.remove(player_id)
                if not room.members:
                    del self.rooms[code]
        timer = self._bot_timers.pop(player_id, None)
        if timer is not None:
            timer.cancel()

    async def _bot_fallback(self, difficulty: Difficulty, player_id: str) -> None:
        await asyncio.sleep(self.settings.bot_wait_seconds)
        # Past this point the task must run to completion, so it may no longer be
        # cancelled; the queue check below catches anyone who left meanwhile.
        self._bot_timers.pop(player_id, None)
        try:
            async with self._lock:
                if not self._available(player_id) or player_id not in self.queues[difficulty]:
                    return  # got a human match (or left) in the meantime
                self._stop_waiting(player_id)
                human = self.manager.get(player_id)
                near = human.rating if human else 1000
                bot_ids = [self._make_bot(near) for _ in range(self.settings.min_players - 1)]
                await self._spawn(difficulty, [player_id, *bot_ids], bots=set(bot_ids))
        except Exception:  # noqa: BLE001
            log.exception("bot fallback failed for %s", player_id)

    def _make_bot(self, near_rating: int) -> str:
        bot_id = "bot-" + "".join(random.choices(string.ascii_lowercase + string.digits, k=8))
        handle = f"{random.choice(BOT_NAMES)} 🤖"
        rating = max(100, near_rating + random.randint(-80, 80))
        self.manager.register_bot(bot_id, handle, rating)
        return bot_id

    # ------------------------------ rooms ------------------------------------

    async def join_room(self, player: Player, code: str) -> None:
        code = code.upper()
        async with self._lock:
            if not self._available(player.id):
                return  # already racing
            existing = self.rooms.get(code)
            if existing is not None and player.id in existing.members:
                return
            self._stop_waiting(player.id)
            room = self.rooms.setdefault(code, Room(DEFAULT_ROOM_DIFFICULTY))
            room.members.append(player.id)
            if len(room.members) >= self.settings.min_players:
                del self.rooms[code]
                await self._spawn(room.difficulty, room.members)

    def reserve_room(self, difficulty: Difficulty) -> str:
        """Reserve an empty room code (REST entry point); filled via WS joinRoom."""
        code = _room_code()
        while code in self.rooms:
            code = _room_code()
        self.rooms[code] = Room(difficulty)
        return code

    # ------------------------------ helpers ----------------------------------

    def _available(self, player_id: str) -> bool:
        p = self.manager.get(player_id)
        return p is not None and p.online and p.match_id is None

    def _public(self, player_id: str) -> PlayerPublic:
        p = self.manager.get(player_id)
        if p is None:
            return PlayerPublic(id=player_id, handle="Player", rating=1000)
        return PlayerPublic(id=p.id, handle=p.handle, rating=p.rating)

    async def _spawn(
        self, difficulty: Difficulty, player_ids: list[str], bots: set[str] | None = None
    ) -> None:
        bots = bots or set()
        for bid in bots:  # persist a bot user row so results FK + ELO work
            bp = self.manager.get(bid)
            if bp is not None:
                await store.ensure_bot_user(bid, bp.handle, bp.rating)

        puzzle = await store.claim_puzzle(difficulty)
        match_id = await store.create_match(puzzle.id, difficulty, player_ids)
        players = [self._public(pid) for pid in player_ids]

        authority = GameAuthority(
            match_id=match_id,
            difficulty=difficulty,
            givens=list(puzzle.givens),
            solution=list(puzzle.solution),
            players=players,
            manager=self.manager,
            settings=self.settings,
            on_finish=self._on_finish,
            bots=bots,
        )
        self.matches[match_id] = authority
        for pid in player_ids:
            p = self.manager.get(pid)
            if p is None:
                continue
            p.match_id = match_id
            if not p.online and not p.is_bot:
                self._arm_grace(p)  # dropped while the match was being set up
            await self.manager.send(pid, authority.match_found_for(pid))
        log.info("match %s started: %s (%s)", match_id, player_ids, difficulty)
        authority.begin()

    def authority_for(self, player: Player) -> GameAuthority | None:
        if player.match_id is None:
            return None
        return self.matches.get(player.match_id)

    def _on_finish(self, match_id: str, over: MatchOver) -> None:
        authority = self.matches.pop(match_id, None)
        if authority is None:
            return
        self._finished[match_id] = (authority, over)
        while len(self._finished) > FINISHED_KEPT:
            self._finished.popitem(last=False)
        for pid in authority.players:
            p = self.manager.get(pid)
            if p is None:
                continue
            if p.is_bot:
                self.manager.remove(pid)
            elif p.match_id == match_id:
                p.match_id = None
                self._disarm_grace(pid)

    # --------------------------- coming and going ----------------------------

    async def on_connect(self, player: Player, claimed_match: str | None) -> None:
        """Bring a (re)connecting player up to date. ``claimed_match`` is the
        match their client believes it is in, if any."""
        self._disarm_grace(player.id)
        authority = self.authority_for(player)
        if authority is not None:
            if authority.status == "countdown":
                await self.manager.send(player.id, authority.match_found_for(player.id))
            else:
                await self.manager.send(player.id, authority.snapshot_for(player.id))
            return
        if claimed_match is None:
            return
        ended = self._finished.get(claimed_match)
        if ended is not None and player.id in ended[0].players:
            await self.manager.send(player.id, ended[0].snapshot_for(player.id))
            await self.manager.send(player.id, ended[1])
        else:
            await self.manager.send(
                player.id, ErrorMsg(code="match_gone", message="That match is over.")
            )

    def on_disconnect(self, player: Player) -> None:
        if player.online:
            return  # an old socket closing after a newer one took over
        self._stop_waiting(player.id)
        if player.match_id is not None:
            self._arm_grace(player)

    async def leave_match(self, player: Player) -> None:
        authority = self.authority_for(player)
        self._disarm_grace(player.id)
        player.match_id = None
        if authority is not None:
            await authority.forfeit(player.id)

    def _arm_grace(self, player: Player) -> None:
        self._disarm_grace(player.id)
        self._grace_timers[player.id] = asyncio.create_task(self._forfeit_after_grace(player))

    def _disarm_grace(self, player_id: str) -> None:
        timer = self._grace_timers.pop(player_id, None)
        if timer is not None:
            timer.cancel()

    async def _forfeit_after_grace(self, player: Player) -> None:
        await asyncio.sleep(self.settings.forfeit_grace_seconds)
        # Off the books before leaving, so leaving can't cancel its own task.
        self._grace_timers.pop(player.id, None)
        try:
            await self.leave_match(player)
        except Exception:  # noqa: BLE001
            log.exception("forfeit failed for %s", player.id)
