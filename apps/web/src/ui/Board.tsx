import { colOf, rowOf, type Board as BoardType, type Notes } from "@sudoku/engine";
import { Cell } from "./Cell.js";
import { cellLooks } from "./cellLook.js";

export interface BoardProps {
  board: BoardType;
  notes: Notes;
  given: boolean[];
  hintSet: Set<number>;
  conflicts: Set<number>;
  sel: number | null;
  onSelect: (index: number) => void;
}

export function Board(props: BoardProps) {
  const { board, notes, onSelect } = props;

  return (
    <div className="board">
      {cellLooks(props).map(({ variant, highlight }, i) => {
        const r = rowOf(i);
        const c = colOf(i);
        return (
          <Cell
            key={i}
            index={i}
            value={board[i] ?? 0}
            notes={notes[i] ?? []}
            variant={variant}
            highlight={highlight}
            borderRight={c % 3 === 2 && c !== 8}
            borderBottom={r % 3 === 2 && r !== 8}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
}
