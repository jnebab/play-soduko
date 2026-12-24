import { act, renderHook } from "@testing-library/react";
import { peersOf } from "@sudoku/engine";
import { describe, expect, it } from "vitest";
import { useSoloGame, type SoloState } from "./useSoloGame.js";

/** An empty cell plus a wrong digit that does NOT duplicate any of its peers. */
function wrongButNotDuplicate(s: SoloState): { cell: number; digit: number } {
  for (let cell = 0; cell < 81; cell++) {
    if (s.board[cell] !== 0) continue;
    const seen = new Set(peersOf(cell).map((p) => s.board[p]));
    for (let digit = 1; digit <= 9; digit++) {
      if (!seen.has(digit) && digit !== s.solution[cell]) return { cell, digit };
    }
  }
  throw new Error("puzzle has no such cell");
}

describe("useSoloGame", () => {
  it("marks a wrong entry red even when it duplicates nothing", () => {
    const { result } = renderHook(() => useSoloGame("expert"));
    const { cell, digit } = wrongButNotDuplicate(result.current.state);

    act(() => result.current.select(cell));
    act(() => result.current.place(digit));
    expect([...result.current.wrong]).toEqual([cell]);
    expect(result.current.state.mistakes).toBe(1);

    // tapping the same number again clears the cell, and the red with it
    act(() => result.current.place(digit));
    expect(result.current.wrong.size).toBe(0);
  });

  it("marks only the wrong entry, never the given it clashes with", () => {
    const { result } = renderHook(() => useSoloGame("easy"));
    const { board, given } = result.current.state;
    const cell = board.findIndex((v, i) => v === 0 && peersOf(i).some((p) => given[p]));
    const clash = peersOf(cell).find((p) => given[p]) as number;

    act(() => result.current.select(cell));
    act(() => result.current.place(board[clash] as number));
    expect([...result.current.wrong]).toEqual([cell]);
  });
});
