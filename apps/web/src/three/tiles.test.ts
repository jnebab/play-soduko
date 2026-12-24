import { emptyBoard, emptyNotes, type CellState } from "@sudoku/engine";
import { describe, expect, it } from "vitest";
import { playerTiles, shadowTiles, type PlayerTilesInput, type Tile } from "./tiles.js";

function tiles(over: Partial<PlayerTilesInput>): Tile[] {
  return playerTiles({
    board: emptyBoard(),
    notes: emptyNotes(),
    given: new Array<boolean>(81).fill(false),
    hintSet: new Set(),
    conflicts: new Set(),
    sel: null,
    ...over,
  });
}
const boardWith = (cells: Record<number, number>): number[] =>
  emptyBoard().map((_, i) => cells[i] ?? 0);

describe("playerTiles", () => {
  it("stands filled cells above empty ones and lifts the selection", () => {
    const t = tiles({ board: boardWith({ 0: 5, 1: 6 }), sel: 1 });
    expect(t[0]!.height).toBeGreaterThan(t[80]!.height);
    expect(t[1]!.height).toBeGreaterThan(t[0]!.height);
    expect(t.filter((x) => x.selected)).toEqual([t[1]]);
  });

  it("tints peers, matching digits and wrong entries like the 2D board", () => {
    const t = tiles({ board: boardWith({ 0: 5, 8: 3, 40: 5 }), conflicts: new Set([8]), sel: 0 });
    expect(t[0]!.surface).toBe("sel");
    expect(t[40]!.surface).toBe("same");
    expect(t[1]!.surface).toBe("peer"); // same row
    expect(t[8]).toMatchObject({ surface: "err", ink: "err", wrong: true }); // beats "peer"
    expect(t[80]!.surface).toBe("paper");
  });

  it("drops notes once a digit is placed", () => {
    const notes = emptyNotes();
    notes[0] = [1, 2];
    expect(tiles({ notes })[0]!.notes).toEqual([1, 2]);
    expect(tiles({ notes, board: boardWith({ 0: 9 }) })[0]!.notes).toEqual([]);
  });
});

describe("shadowTiles", () => {
  it("shows an opponent's progress without any digits or notes", () => {
    const states: CellState[] = ["empty", "given", "filled", "wrong"];
    const t = shadowTiles(states);
    expect(t.every((x) => x.digit === 0 && x.notes.length === 0)).toBe(true);
    expect(t[0]!.height).toBeLessThan(t[1]!.height);
    expect(t[1]!.height).toBeLessThan(t[2]!.height);
    expect(t[3]!.wrong).toBe(true);
  });
});
