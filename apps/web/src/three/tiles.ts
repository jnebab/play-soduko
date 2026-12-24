import type { CellState, Notes } from "@sudoku/engine";
import { cellLooks, type CellLookInput } from "../ui/cellLook.js";

/** Colour of a tile's body. Names map to the CSS palette in palette.ts. */
export type Surface = "paper" | "peer" | "same" | "sel" | "err" | "shadowGiven" | "shadowOk" | "shadowWrong";
/** Colour of the digit printed on a tile. */
export type Ink = "ink" | "accent" | "accentDeep" | "err";

/** Everything the 3D scene needs to know about one cell. Plain data, no three.js. */
export interface Tile {
  /** how far the tile's top stands above the tray, in cell widths */
  height: number;
  surface: Surface;
  /** 1..9, or 0 for no digit */
  digit: number;
  ink: Ink;
  notes: readonly number[];
  selected: boolean;
  /** shakes once when this turns true */
  wrong: boolean;
}

const EMPTY_HEIGHT = 0.1;
const FILLED_HEIGHT = 0.38;
const SELECTED_LIFT = 0.16;
const NO_NOTES: readonly number[] = [];

export interface PlayerTilesInput extends CellLookInput {
  notes: Notes;
}

/** Your own board: empty cells sit low, filled ones stand up, the selected one lifts. */
export function playerTiles(input: PlayerTilesInput): Tile[] {
  return cellLooks(input).map(({ variant, highlight }, i) => {
    const digit = input.board[i] ?? 0;
    const wrong = variant === "err";
    const selected = highlight === "sel";

    // Same precedence as the .cell.* rules in styles.css.
    let surface: Surface = "paper";
    if (selected) surface = "sel";
    else if (wrong) surface = "err";
    else if (highlight === "same") surface = "same";
    else if (highlight === "peer") surface = "peer";

    let ink: Ink = "ink";
    if (wrong) ink = "err";
    else if (selected || variant === "hint") ink = "accentDeep";
    else if (variant === "user") ink = "accent";
    else if (highlight === "same") ink = "accentDeep";

    return {
      height: (digit ? FILLED_HEIGHT : EMPTY_HEIGHT) + (selected ? SELECTED_LIFT : 0),
      surface,
      digit,
      ink,
      notes: digit ? NO_NOTES : (input.notes[i] ?? NO_NOTES),
      selected,
      wrong,
    };
  });
}

const SHADOW: Record<CellState, Pick<Tile, "height" | "surface">> = {
  empty: { height: 0.08, surface: "paper" },
  given: { height: 0.3, surface: "shadowGiven" },
  filled: { height: 0.85, surface: "shadowOk" },
  wrong: { height: 0.85, surface: "shadowWrong" },
};

/**
 * An opponent's board as relief: it rises as they fill it in. Built from cell
 * STATES only, so there is no digit to leak here even by accident.
 */
export function shadowTiles(cells: readonly CellState[]): Tile[] {
  return cells.map((state) => ({
    ...SHADOW[state],
    digit: 0,
    ink: "ink",
    notes: NO_NOTES,
    selected: false,
    wrong: state === "wrong",
  }));
}
