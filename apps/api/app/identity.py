"""Anonymous identity (MVP auth).

A client proves who it is with a secret ``key`` it generated itself. Everyone
else only ever sees the ``public_id`` derived from it, so knowing a player's id
is not enough to act as them.
"""

from __future__ import annotations

import hashlib


def public_id(key: str) -> str:
    """The id a player is known by. One-way, so it never gives their key away."""
    return hashlib.sha256(key.encode()).hexdigest()[:32]
