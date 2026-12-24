# Protocol — the contract

This file is the **single source of truth** for client/server messages and data shapes. The TS types in `apps/web` and the Pydantic models in `apps/api` must mirror it. If they disagree, this doc wins (update it deliberately).

> A cell index is `0..80` (`row*9 + col`). A digit is `1..9`. `0`/`null` = empty.

## Shared shapes
```ts
type Difficulty = "easy" | "medium" | "hard" | "expert";
type CellState  = "given" | "filled" | "wrong" | "empty";   // shadow grid uses these — NEVER digits

interface PlayerPublic { id: string; handle: string; rating: number; }

// What spectators/opponents see of a player — STATES ONLY, no values
interface ShadowProgress {
  playerId: string;
  cells: CellState[];      // length 81, no digits
  filled: number;          // 0..81
  mistakes: number;
  elapsedMs: number;
}
```

## Client → Server
```ts
type ClientMsg =
  | { t: "joinQueue"; difficulty: Difficulty }
  | { t: "joinRoom"; code: string }
  | { t: "ready" }                                   // ack countdown
  | { t: "placeMove"; cell: number; value: number }  // value 1..9
  | { t: "eraseMove"; cell: number }
  | { t: "noteMove";  cell: number; value: number }  // toggle pencil mark (local-ish; server tracks fill state)
  | { t: "leaveMatch" }                              // forfeit: you place last, and may queue again at once
  | { t: "ping" };
```
Connect with `/ws?key=…&handle=…`. `key` is a random secret the client keeps to itself. The server derives the public player id from it (one-way), and that id is the only thing other players ever see. When reconnecting, add `&match=<matchId>` for the match the client believes it is in, and do **not** re-send `joinQueue`/`joinRoom`.

Moves over the rate limit are **delayed, not dropped**, so a client's optimistic board never drifts from the server's.

Rules: server **ignores** moves targeting given/locked cells and any move from a spectator connection. `value`/`cell` are range-checked server-side.

## Server → Client
```ts
type ServerMsg =
  | { t: "matchFound"; matchId: string; youId: string; players: PlayerPublic[]; difficulty: Difficulty }
  | { t: "countdown"; secondsLeft: number }
  | { t: "matchStart"; givens: number[]; startTs: number; players: PlayerPublic[] }  // givens length 81; NO solution
  | { t: "moveAck"; cell: number; ok: boolean }      // private: correctness for the mover only
  | { t: "opponentProgress"; progress: ShadowProgress }   // coalesced ~3/s per player
  | { t: "stateSnapshot"; matchId: string; youId: string; difficulty: Difficulty; players: PlayerPublic[]; givens: number[];
      you: { cells: number[]; notes: number[][]; wrong: number[]; mistakes: number };
      opponents: ShadowProgress[]; startTs: number; serverNow: number }            // on (re)connect; enough to rebuild from nothing
  | { t: "matchOver"; results: MatchResult[] }
  | { t: "error"; code: string; message: string }
  | { t: "pong" };

interface MatchResult { playerId: string; placement: number; finishMs: number | null; mistakes: number; ratingDelta: number; }
```
Notes:
- `givens` (in `matchStart` and `stateSnapshot`) is the **only** puzzle data the client ever receives. The solution stays server-side.
- `stateSnapshot.you.wrong` repeats the mover's own private `moveAck` results; opponents still only appear as `ShadowProgress`.
- **On (re)connect** the server answers with: `matchFound` if the match is still counting down; `stateSnapshot` if it is running; `stateSnapshot` then `matchOver` if it ended while the player was away; or `error { code: "match_gone" }` if it knows no such match.
- **Leaving:** `leaveMatch`, or staying disconnected longer than the grace window (`FORFEIT_GRACE_SECONDS`, default 60), forfeits. When nobody is left to race the match ends immediately, so a winner by forfeit has `finishMs: null`.
- `moveAck.ok` is the mover's private correctness signal; opponents only ever get `opponentProgress`.
- Official time = `serverReceiveTs(completing move) − startTs`; `serverNow` lets clients correct drift.

## REST (auth, matchmaking fallback, data)
```
GET  /health
GET  /me?key=&handle=        # same secret key as /ws; returns the public id
POST /auth/...                  # session / token (mechanism TBD)
GET  /puzzles/next?difficulty=  # returns { id, givens } — NEVER solution
POST /matches                   # create/queue (alt to WS joinQueue)
GET  /matches/{id}              # post-game summary
GET  /leaderboard?window=
```

## Data model (Postgres / SQLModel)
```
users(id pk, handle, rating int, created_at)
puzzles(id pk, difficulty, givens int[81], solution int[81]  -- SERVER ONLY, never serialized out)
matches(id pk, puzzle_id fk, status, started_at, ended_at, winner_id fk?)
match_players(match_id fk, user_id fk, finish_ms int?, mistakes int, placement int, pk(match_id,user_id))
```
