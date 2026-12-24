import { boxOf, colOf, rowOf, type Board } from "@sudoku/engine";

export type CellVariant = "given" | "user" | "hint" | "err" | null;
export type CellHighlight = "sel" | "same" | "peer" | null;

export interface CellLook {
  variant: CellVariant;
  highlight: CellHighlight;
}

export interface CellLookInput {
  board: Board;
  given: boolean[];
  hintSet: Set<number>;
  conflicts: Set<number>;
  sel: number | null;
}

/** How each cell should look. Shared by the 2D and 3D boards so they can't drift. */
export function cellLooks({ board, given, hintSet, conflicts, sel }: CellLookInput): CellLook[] {
  const selVal = sel != null ? (board[sel] ?? 0) : 0;

  return board.map((v, i) => {
    let highlight: CellHighlight = null;
    if (i === sel) highlight = "sel";
    else if (selVal && v === selVal) highlight = "same";
    else if (
      sel != null &&
      (rowOf(i) === rowOf(sel) || colOf(i) === colOf(sel) || boxOf(i) === boxOf(sel))
    )
      highlight = "peer";

    let variant: CellVariant = null;
    if (v) {
      if (conflicts.has(i)) variant = "err";
      else if (given[i]) variant = "given";
      else if (hintSet.has(i)) variant = "hint";
      else variant = "user";
    }

    return { variant, highlight };
  });
}
