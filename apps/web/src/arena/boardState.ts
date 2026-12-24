import {
  emptyBoard,
  emptyNotes,
  peersOf,
  type Board,
  type ClientMsg,
  type Notes,
  type ServerMsg,
} from "@sudoku/engine";

/** The player's own board as the client sees it. */
export interface BoardState {
  board: Board;
  given: boolean[];
  notes: Notes;
  /** cells the server has told us are wrong */
  wrong: Set<number>;
  mistakes: number;
}

export type Move = Extract<ClientMsg, { t: "placeMove" | "eraseMove" | "noteMove" }>;
export type Snapshot = Extract<ServerMsg, { t: "stateSnapshot" }>;

export const isMove = (msg: ClientMsg): msg is Move =>
  msg.t === "placeMove" || msg.t === "eraseMove" || msg.t === "noteMove";

export const freshBoard = (givens: Board = emptyBoard()): BoardState => ({
  board: givens.slice(),
  given: givens.map((v) => v !== 0),
  notes: emptyNotes(),
  wrong: new Set<number>(),
  mistakes: 0,
});

/** Show a move immediately; the server confirms or corrects it with a moveAck. */
export function applyMove(s: BoardState, move: Move): BoardState {
  const { cell } = move;
  if (s.given[cell]) return s;
  const board = s.board.slice();
  const notes = s.notes.map((n) => n.slice());

  if (move.t === "noteMove") {
    if (board[cell] !== 0) return s;
    const marks = notes[cell] ?? [];
    notes[cell] = marks.includes(move.value)
      ? marks.filter((n) => n !== move.value)
      : [...marks, move.value].sort((a, b) => a - b);
    return { ...s, notes };
  }

  board[cell] = move.t === "placeMove" ? move.value : 0;
  notes[cell] = [];
  if (move.t === "placeMove") {
    for (const p of peersOf(cell)) notes[p] = (notes[p] ?? []).filter((n) => n !== move.value);
  }
  const wrong = new Set(s.wrong);
  wrong.delete(cell);
  return { ...s, board, notes, wrong };
}

export function applyAck(s: BoardState, cell: number, ok: boolean): BoardState {
  const wrong = new Set(s.wrong);
  if (ok) wrong.delete(cell);
  else if (s.board[cell] !== 0) wrong.add(cell); // unless it was erased meanwhile
  return { ...s, wrong, mistakes: s.mistakes + (ok ? 0 : 1) };
}

/**
 * Rebuild the board from the server's snapshot. Moves made while offline reach
 * the server only after it has taken the snapshot, so put them back on top.
 */
export function fromSnapshot(snapshot: Snapshot, unsent: readonly Move[]): BoardState {
  const { you, givens } = snapshot;
  return unsent.reduce(applyMove, {
    board: you.cells.slice(),
    given: givens.map((v) => v !== 0),
    notes: you.notes.map((n) => n.slice()),
    wrong: new Set(you.wrong),
    mistakes: you.mistakes,
  });
}
