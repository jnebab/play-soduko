import { fireEvent, render, waitFor } from "@testing-library/react";
import { emptyBoard, emptyNotes } from "@sudoku/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GameBoard } from "./GameBoard.js";

afterEach(() => vi.restoreAllMocks());

describe("GameBoard", () => {
  it("stays playable on the 2D board when WebGL is unavailable", async () => {
    // jsdom has no WebGL, which is exactly the situation being tested.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const onSelect = vi.fn();
    const { container } = render(
      <GameBoard
        view="3d"
        theme="light"
        board={emptyBoard()}
        notes={emptyNotes()}
        given={new Array<boolean>(81).fill(false)}
        hintSet={new Set()}
        conflicts={new Set()}
        sel={null}
        onSelect={onSelect}
      />,
    );
    const cells = () => container.querySelectorAll<HTMLButtonElement>(".board .cell");

    expect(cells()).toHaveLength(81); // while the 3D chunk loads
    await waitFor(() => expect(warn).toHaveBeenCalled(), { timeout: 10_000 });
    expect(cells()).toHaveLength(81); // and after it has failed

    fireEvent.click(cells()[7]!);
    expect(onSelect).toHaveBeenCalledWith(7);
  });
});
