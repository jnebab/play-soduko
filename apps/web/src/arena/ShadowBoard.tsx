import { memo } from "react";
import { formatTime, type ShadowProgress } from "@sudoku/engine";
import { Or2D, Shadow3D } from "../ui/lazy3d.js";
import type { ViewMode } from "../ui/viewMode.js";

export interface ShadowBoardProps {
  progress: ShadowProgress;
  handle: string;
  rating?: number;
  online: boolean;
  view: ViewMode;
  theme: string;
}

function ShadowBoardInner({
  progress,
  handle,
  rating,
  online,
  view,
  theme,
}: ShadowBoardProps) {
  const pct = Math.round((progress.filled / 81) * 100);
  const flat = (
    <div className="shadow">
      {progress.cells.map((state, i) => (
        <div key={i} className={"sh " + state} />
      ))}
    </div>
  );
  return (
    <div className="opp">
      <div className="opp-head">
        <div className="who">
          <span className={"conn-dot" + (online ? "" : " down")} />
          {handle}
          {rating !== undefined && <small>{rating}</small>}
        </div>
        <div className="pct">{pct}%</div>
      </div>
      <div role="img" aria-label={`${handle}: ${progress.filled} of 81 filled`}>
        {view === "2d" ? (
          flat
        ) : (
          <Or2D fallback={flat}>
            <Shadow3D cells={progress.cells} theme={theme} />
          </Or2D>
        )}
      </div>
      <div className="opp-meta">
        <span>{progress.filled}/81 filled</span>
        <span>{progress.mistakes} mistakes</span>
        <span>{formatTime(Math.floor(progress.elapsedMs / 1000))}</span>
      </div>
    </div>
  );
}

export const ShadowBoard = memo(ShadowBoardInner);
