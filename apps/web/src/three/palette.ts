import { Color } from "three";
import type { Ink, Surface } from "./tiles.js";

export interface Palette {
  surface: Record<Surface, Color>;
  ink: Record<Ink, Color>;
  note: Color;
  tray: Color;
  ring: Color;
}

/** Read the live CSS variables, so styles.css stays the only place colours are defined. */
export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string): Color => new Color(css.getPropertyValue(name).trim());
  const paper = v("--paper");
  return {
    surface: {
      paper,
      peer: v("--peer"),
      same: v("--same"),
      sel: v("--sel"),
      err: v("--err-bg"),
      shadowGiven: paper.clone().lerp(v("--ink"), 0.16),
      shadowOk: v("--ok"),
      shadowWrong: v("--err"),
    },
    ink: {
      ink: v("--ink"),
      accent: v("--accent"),
      accentDeep: v("--accent-deep"),
      err: v("--err"),
    },
    note: v("--note"),
    tray: v("--line-strong"),
    ring: v("--accent"),
  };
}
