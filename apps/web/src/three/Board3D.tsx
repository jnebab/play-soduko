import { memo, useMemo, useRef, type PointerEvent } from "react";
import { colOf, rowOf } from "@sudoku/engine";
import type { BoardProps } from "../ui/Board.js";
import { playerTiles, type Tile } from "./tiles.js";
import { useBoardScene } from "./useBoardScene.js";

const OPTIONS = { tilt: 0.37, shadowMapSize: 1024 };
/** pointer travel, in px, before a tap becomes a drag */
const DRAG_SLOP = 8;
const RADIANS_PER_PX = 0.0045;

export interface Board3DProps extends BoardProps {
  theme: string;
}

export function Board3D({ theme, onSelect, ...props }: Board3DProps) {
  const { board, notes, given, hintSet, conflicts, sel } = props;
  const tiles = useMemo(
    () => playerTiles({ board, notes, given, hintSet, conflicts, sel }),
    [board, notes, given, hintSet, conflicts, sel],
  );
  const { canvasRef, sceneRef } = useBoardScene(tiles, theme, OPTIONS);
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null);

  const cellAt = (e: PointerEvent<HTMLCanvasElement>): number | null => {
    const box = e.currentTarget.getBoundingClientRect();
    return (
      sceneRef.current?.pick(
        (e.clientX - box.left) / box.width,
        (e.clientY - box.top) / box.height,
      ) ?? null
    );
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, y: e.clientY, dragging: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    const p = press.current;
    if (!p) {
      if (e.pointerType === "mouse") {
        const over = cellAt(e);
        sceneRef.current?.setHover(over);
        e.currentTarget.style.cursor = over === null ? "grab" : "pointer";
      }
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.dragging && Math.hypot(dx, dy) > DRAG_SLOP) {
      p.dragging = true;
      sceneRef.current?.setHover(null);
      e.currentTarget.style.cursor = "grabbing";
    }
    if (p.dragging) sceneRef.current?.peek(-dx * RADIANS_PER_PX, -dy * RADIANS_PER_PX);
  };

  const endPress = (): void => {
    press.current = null;
    sceneRef.current?.release();
  };

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>): void => {
    const p = press.current;
    endPress();
    if (!p || p.dragging) return;
    const cell = cellAt(e);
    if (cell !== null) onSelect(cell);
  };

  return (
    <div className="stage">
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={endPress}
        onPointerLeave={() => sceneRef.current?.setHover(null)}
      />
      <CellButtons
        tiles={tiles}
        given={given}
        onSelect={onSelect}
        onFocusCell={(i) => sceneRef.current?.setHover(i)}
      />
    </div>
  );
}

interface CellButtonsProps {
  tiles: Tile[];
  given: boolean[];
  onSelect: (index: number) => void;
  onFocusCell: (index: number | null) => void;
}

function describe(tile: Tile, given: boolean): string {
  if (!tile.digit) return tile.notes.length ? `notes ${tile.notes.join(" ")}` : "empty";
  return `${tile.digit}${given ? ", given" : ""}${tile.wrong ? ", wrong" : ""}`;
}

/** A canvas is opaque to keyboards and screen readers, so mirror it with real buttons. */
const CellButtons = memo(function CellButtons({
  tiles,
  given,
  onSelect,
  onFocusCell,
}: CellButtonsProps) {
  return (
    <div className="visually-hidden">
      {tiles.map((tile, i) => (
        <button
          key={i}
          type="button"
          aria-label={`Row ${rowOf(i) + 1}, column ${colOf(i) + 1}, ${describe(tile, given[i] === true)}`}
          aria-pressed={tile.selected}
          onClick={() => onSelect(i)}
          onFocus={() => onFocusCell(i)}
          onBlur={() => onFocusCell(null)}
        />
      ))}
    </div>
  );
});
