import { useMemo } from "react";
import type { CellState } from "@sudoku/engine";
import { shadowTiles } from "./tiles.js";
import { useBoardScene } from "./useBoardScene.js";

const OPTIONS = { tilt: 0.86, shadowMapSize: 512 };

export interface Shadow3DProps {
  cells: CellState[];
  theme: string;
}

/** An opponent's shadow grid as rising relief. States only, never digits. */
export function Shadow3D({ cells, theme }: Shadow3DProps) {
  const tiles = useMemo(() => shadowTiles(cells), [cells]);
  const { canvasRef } = useBoardScene(tiles, theme, OPTIONS);
  return (
    <div className="stage stage-shadow">
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  );
}
