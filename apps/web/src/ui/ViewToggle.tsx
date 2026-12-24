import { I, Svg } from "../icons.js";
import type { ViewMode } from "./viewMode.js";

export interface ViewToggleProps {
  view: ViewMode;
  onToggle: () => void;
}

export function ViewToggle({ view, onToggle }: ViewToggleProps) {
  return (
    <button
      type="button"
      className={"icon-btn" + (view === "3d" ? " on" : "")}
      onClick={onToggle}
      aria-label="3D board"
      aria-pressed={view === "3d"}
    >
      <Svg d={I.cube} />
    </button>
  );
}
