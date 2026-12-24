import { assign, setup } from "xstate";
import type { Difficulty, MatchResult, PlayerPublic } from "@sudoku/engine";

export interface ArenaContext {
  matchId: string | null;
  youId: string | null;
  difficulty: Difficulty | null;
  players: PlayerPublic[];
  secondsLeft: number;
  startTs: number | null;
  results: MatchResult[];
  error: string | null;
}

export type ArenaEvent =
  | { type: "CONNECTED" }
  | {
      type: "MATCH_FOUND";
      matchId: string;
      youId: string;
      players: PlayerPublic[];
      difficulty: Difficulty;
    }
  | { type: "COUNTDOWN"; secondsLeft: number }
  | { type: "MATCH_START"; startTs: number; players: PlayerPublic[] }
  | {
      type: "RESUME";
      matchId: string;
      youId: string;
      players: PlayerPublic[];
      difficulty: Difficulty;
      startTs: number;
    }
  | { type: "MATCH_OVER"; results: MatchResult[] }
  | { type: "SERVER_ERROR"; code: string; message: string };

/**
 * Match lifecycle, mirroring docs/ARCHITECTURE.md:
 *   connecting → queue → countdown → playing → finished
 * with a terminal `failed` state for protocol errors. The server can resume a
 * running match (after a reload or a dropped connection) or end it (somebody
 * finished or left) at any moment, so those two are accepted in every phase.
 */
export const arenaMachine = setup({
  types: {
    context: {} as ArenaContext,
    events: {} as ArenaEvent,
  },
  actions: {
    setMatch: assign(({ event }) => {
      if (event.type !== "MATCH_FOUND") return {};
      const { matchId, youId, players, difficulty } = event;
      return { matchId, youId, players, difficulty };
    }),
    setCountdown: assign(({ event }) =>
      event.type === "COUNTDOWN" ? { secondsLeft: event.secondsLeft } : {},
    ),
    setStart: assign(({ event }) =>
      event.type === "MATCH_START" ? { startTs: event.startTs, players: event.players } : {},
    ),
    setResume: assign(({ event }) => {
      if (event.type !== "RESUME") return {};
      const { matchId, youId, players, difficulty, startTs } = event;
      return { matchId, youId, players, difficulty, startTs };
    }),
    setResults: assign(({ event }) =>
      event.type === "MATCH_OVER" ? { results: event.results } : {},
    ),
    setError: assign(({ event }) =>
      event.type === "SERVER_ERROR" ? { error: event.message } : {},
    ),
  },
}).createMachine({
  id: "arena",
  initial: "connecting",
  context: {
    matchId: null,
    youId: null,
    difficulty: null,
    players: [],
    secondsLeft: 3,
    startTs: null,
    results: [],
    error: null,
  },
  on: {
    SERVER_ERROR: { target: ".failed", actions: "setError" },
    RESUME: { target: ".playing", actions: "setResume" },
    MATCH_OVER: { target: ".finished", actions: "setResults" },
  },
  states: {
    connecting: {
      on: { CONNECTED: "queue", MATCH_FOUND: { target: "countdown", actions: "setMatch" } },
    },
    queue: {
      on: { MATCH_FOUND: { target: "countdown", actions: "setMatch" } },
    },
    countdown: {
      on: {
        COUNTDOWN: { actions: "setCountdown" },
        MATCH_START: { target: "playing", actions: "setStart" },
      },
    },
    playing: {},
    finished: { type: "final" },
    failed: {},
  },
});
