import { useCallback, useState } from "react";

export type ViewMode = "3d" | "2d";

const KEY = "sudoku.view";

function load(): ViewMode {
  try {
    return localStorage.getItem(KEY) === "2d" ? "2d" : "3d";
  } catch {
    return "3d";
  }
}

/** Which board to show, remembered between visits. */
export function useViewMode(): [ViewMode, () => void] {
  const [view, setView] = useState<ViewMode>(load);
  const toggle = useCallback(() => {
    const next = view === "3d" ? "2d" : "3d";
    setView(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* ignore storage errors */
    }
  }, [view]);
  return [view, toggle];
}
