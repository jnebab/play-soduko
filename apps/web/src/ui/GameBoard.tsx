import { Board, type BoardProps } from "./Board.js";
import { Board3D, Or2D } from "./lazy3d.js";
import type { ViewMode } from "./viewMode.js";

export interface GameBoardProps extends BoardProps {
  view: ViewMode;
  theme: string;
}

/** The player's board in whichever view they chose. */
export function GameBoard({ view, theme, ...board }: GameBoardProps) {
  const flat = <Board {...board} />;
  if (view === "2d") return flat;
  return (
    <Or2D fallback={flat}>
      <Board3D {...board} theme={theme} />
    </Or2D>
  );
}
