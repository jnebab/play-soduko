"""WebSocket gateway endpoint.

Auth (MVP): the client supplies a stable secret ``key`` + ``handle`` as query
params (anonymous identity persisted client-side), plus the ``match`` it believes
it is in when reconnecting. See identity.py for how the two relate. Heartbeat via
ping/pong. Inbound moves are rate-limited and routed to the match's GameAuthority.
Reconnects get a ``stateSnapshot`` replay.
"""

from __future__ import annotations

import asyncio
import logging
import time

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from starlette.websockets import WebSocketState

from . import store
from .connections import Player
from .db import session_scope
from .identity import public_id
from .runtime import manager, matchmaking, settings
from .schemas import (
    CLIENT_MSG_ADAPTER,
    EraseMove,
    ErrorMsg,
    JoinQueue,
    JoinRoom,
    LeaveMatch,
    NoteMove,
    Ping,
    PlaceMove,
    Pong,
    Ready,
)

log = logging.getLogger("sudoku.ws")

router = APIRouter()

_MOVE_TYPES = (PlaceMove, EraseMove, NoteMove)


async def _pace_move(player: Player) -> None:
    """Rate-limit by delaying, not dropping. Clients show moves optimistically, so
    a dropped one would leave their board disagreeing with ours for good — and a
    reconnecting client legitimately flushes a burst of moves at once."""
    now = time.monotonic()
    wait = player._window_start + 1.0 - now
    if wait > 0 and player._window_count >= settings.move_rate_limit:
        await asyncio.sleep(wait)
        now = time.monotonic()
        wait = 0
    if wait <= 0:
        player._window_start = now
        player._window_count = 0
    player._window_count += 1


@router.websocket("/ws")
async def ws_endpoint(websocket: WebSocket) -> None:
    key = websocket.query_params.get("key")
    handle = websocket.query_params.get("handle") or "Player"
    if not key:
        await websocket.close(code=4001)
        return
    player_id = public_id(key)
    arrival = manager.arrive()

    await websocket.accept()

    # upsert user, read rating
    async with session_scope() as session:
        user = await store.get_or_create_user(session, player_id, handle)
        rating = user.rating

    player = manager.connect(player_id, handle, websocket, rating, arrival)

    try:
        if player.socket is websocket:
            await matchmaking.on_connect(player, websocket.query_params.get("match"))
        # a failed send marks the socket closed, after which receiving would raise
        while websocket.application_state is WebSocketState.CONNECTED:
            raw = await websocket.receive_text()
            try:
                msg = CLIENT_MSG_ADAPTER.validate_json(raw)
            except ValidationError:
                await manager.send(player_id, ErrorMsg(code="bad_message", message="malformed"))
                continue

            if isinstance(msg, Ping):
                await manager.send(player_id, Pong())
                continue

            if isinstance(msg, _MOVE_TYPES):
                await _pace_move(player)
                authority = matchmaking.authority_for(player)
                if authority is not None:
                    await authority.handle_move(player_id, msg)
                continue

            if isinstance(msg, JoinQueue):
                await matchmaking.join_queue(player, msg.difficulty)
            elif isinstance(msg, JoinRoom):
                await matchmaking.join_room(player, msg.code)
            elif isinstance(msg, LeaveMatch):
                await matchmaking.leave_match(player)
            elif isinstance(msg, Ready):
                pass  # countdown is automatic in MVP
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        log.exception("ws loop error for %s", player_id)
    finally:
        manager.disconnect(player_id, websocket)
        matchmaking.on_disconnect(player)
