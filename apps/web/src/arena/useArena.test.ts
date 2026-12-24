import { act, renderHook } from "@testing-library/react";
import type { ClientMsg, ServerMsg } from "@sudoku/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeMatch } from "./activeMatch.js";
import { useArena, type ArenaIntent } from "./useArena.js";

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all[FakeSocket.all.length - 1]!;
  }

  readyState = 0;
  sent: ClientMsg[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as ClientMsg);
  }
  close(): void {
    this.readyState = 3;
  }

  open(): void {
    act(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  drop(): void {
    act(() => {
      this.readyState = 3;
      this.onclose?.();
    });
  }
  receive(msg: ServerMsg): void {
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }));
  }
}

const EMPTY: number[] = new Array<number>(81).fill(0);
const GIVENS = EMPTY.map((_, i) => (i === 0 ? 5 : 0));
const PLAYERS = [
  { id: "me", handle: "Me", rating: 1000 },
  { id: "them", handle: "Them", rating: 1000 },
];

function snapshot(cells: Record<number, number>, over: { wrong?: number[]; mistakes?: number } = {}): ServerMsg {
  return {
    t: "stateSnapshot",
    matchId: "m1",
    youId: "me",
    difficulty: "hard",
    players: PLAYERS,
    givens: GIVENS,
    you: {
      cells: GIVENS.map((v, i) => cells[i] ?? v),
      notes: EMPTY.map(() => []),
      wrong: over.wrong ?? [],
      mistakes: over.mistakes ?? 0,
    },
    opponents: [],
    startTs: 1000,
    serverNow: Date.now(),
  };
}

const arena = (intent: ArenaIntent) => renderHook(() => useArena(intent)).result;
const matchParam = (s: FakeSocket): string | null => new URL(s.url).searchParams.get("match");

function startMatch() {
  const result = arena({ kind: "queue", difficulty: "hard" });
  FakeSocket.last.open();
  FakeSocket.last.receive({ t: "matchFound", matchId: "m1", youId: "me", players: PLAYERS, difficulty: "hard" });
  FakeSocket.last.receive({ t: "matchStart", givens: GIVENS, startTs: 1000, players: PLAYERS });
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  localStorage.setItem("sudoku.identity", JSON.stringify({ key: "secret", handle: "Me" }));
  sessionStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useArena", () => {
  it("walks back into the match after a reload", () => {
    startMatch();
    expect(activeMatch()).toBe("m1"); // what App reads after a reload

    const result = arena({ kind: "resume", matchId: "m1" });
    const socket = FakeSocket.last;
    expect(matchParam(socket)).toBe("m1");
    socket.open();
    expect(socket.sent).toEqual([]); // must not queue for a new match
    socket.receive(snapshot({ 1: 7, 2: 8 }, { wrong: [2], mistakes: 3 }));

    expect(result.current.phase).toBe("playing");
    expect(result.current.board.slice(0, 3)).toEqual([5, 7, 8]);
    expect(result.current.given.slice(0, 2)).toEqual([true, false]);
    expect(result.current.conflicts).toEqual(new Set([2]));
    expect(result.current.mistakes).toBe(3);
    expect(result.current.context).toMatchObject({ youId: "me", difficulty: "hard", startTs: 1000, players: PLAYERS });
  });

  it("resumes, rather than re-queues, when a match is found while looking for one", () => {
    const result = arena({ kind: "queue", difficulty: "easy" });
    FakeSocket.last.open();
    FakeSocket.last.receive(snapshot({}));
    expect(result.current.phase).toBe("playing");
  });

  it("keeps moves made while the connection was down", () => {
    const result = startMatch();
    const first = FakeSocket.last;
    act(() => result.current.select(10));
    act(() => result.current.place(4));
    first.drop();
    expect(result.current.conn).not.toBe("open");

    act(() => result.current.select(11));
    act(() => result.current.place(6)); // offline
    act(() => vi.advanceTimersByTime(1000));

    const second = FakeSocket.last;
    expect(second).not.toBe(first);
    expect(matchParam(second)).toBe("m1");
    second.open();
    expect(second.sent).toEqual([{ t: "placeMove", cell: 11, value: 6 }]);
    second.receive(snapshot({ 10: 4 })); // taken before the server read that move
    expect(result.current.board.slice(10, 12)).toEqual([4, 6]);
  });

  it("shows the result of a match that ended before it could reconnect", () => {
    const result = arena({ kind: "resume", matchId: "m1" });
    FakeSocket.last.open();
    FakeSocket.last.receive(snapshot({}));
    FakeSocket.last.receive({ t: "matchOver", results: [] });
    expect(result.current.phase).toBe("finished");
    expect(activeMatch()).toBeNull();
  });

  it("ends the match when the opponent leaves during the countdown", () => {
    const result = arena({ kind: "queue", difficulty: "hard" });
    FakeSocket.last.open();
    FakeSocket.last.receive({ t: "matchFound", matchId: "m1", youId: "me", players: PLAYERS, difficulty: "hard" });
    FakeSocket.last.receive({ t: "matchOver", results: [] });
    expect(result.current.phase).toBe("finished");
  });

  it("stops trying to rejoin a match the server no longer knows", () => {
    startMatch();
    const result = arena({ kind: "resume", matchId: "m1" });
    FakeSocket.last.open();
    FakeSocket.last.receive({ t: "error", code: "match_gone", message: "That match is over." });
    expect(result.current.phase).toBe("failed");
    expect(activeMatch()).toBeNull();
  });

  it("tells the server when leaving, and forgets the match", () => {
    const result = startMatch();
    act(() => result.current.leave());
    expect(FakeSocket.last.sent.at(-1)).toEqual({ t: "leaveMatch" });
    expect(activeMatch()).toBeNull();
  });

  it("counts every wrong move the server reports", () => {
    const result = startMatch();
    act(() => result.current.select(10));
    act(() => result.current.place(4));
    act(() => result.current.place(6));
    FakeSocket.last.receive({ t: "moveAck", cell: 10, ok: false });
    FakeSocket.last.receive({ t: "moveAck", cell: 10, ok: false });
    expect(result.current.mistakes).toBe(2);
    expect(result.current.conflicts.has(10)).toBe(true);
  });
});
