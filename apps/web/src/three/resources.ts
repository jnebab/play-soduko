import {
  CanvasTexture,
  MeshBasicMaterial,
  MeshLambertMaterial,
  ShadowMaterial,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** Dimensions in cell widths: neighbouring cells are 1 apart. */
export const TILE_SIZE = 0.93;
export const TILE_DEPTH = 0.95;
/** extra gap between 3x3 boxes */
export const BOX_GAP = 0.12;
export const TRAY_SIZE = 9 + 2 * BOX_GAP + 0.42;
export const TRAY_DEPTH = 0.8;

/** Shared by every board on the page and never disposed, like the stage itself. */
export const tileGeometry = new RoundedBoxGeometry(TILE_SIZE, TILE_DEPTH, TILE_SIZE, 2, 0.08);
export const ringGeometry = new RoundedBoxGeometry(
  TILE_SIZE + 0.13,
  TILE_DEPTH,
  TILE_SIZE + 0.13,
  2,
  0.1,
);
export const trayGeometry = new RoundedBoxGeometry(TRAY_SIZE, TRAY_DEPTH, TRAY_SIZE, 4, 0.24);

/**
 * Tiles are deep blocks that slide in and out of the tray. Flatten whatever is
 * under the tray's surface: drawn there, tile sides that are edge-on to the
 * camera flicker through the tray's front as dark hairlines.
 */
function trimBelowTray(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <begin_vertex>",
    `#include <begin_vertex>
    float originY = modelMatrix[3].y;
    #ifdef USE_INSTANCING
      originY += instanceMatrix[3].y;
    #endif
    transformed.y = max(transformed.y, -0.02 - originY);`,
  );
}

/** Matte on purpose: a specular highlight washes the dark palette out to grey. */
export function createBlockMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial();
  material.onBeforeCompile = trimBelowTray;
  return material;
}

export const tileMaterial = createBlockMaterial();
export const groundMaterial = new ShadowMaterial({ opacity: 0.16 });

/* ------------------------------ digit atlas ------------------------------- */

const GLYPH_PX = 192;
const COLUMNS = 3;

function drawGlyphs(ctx: CanvasRenderingContext2D): void {
  const side = GLYPH_PX * COLUMNS;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${GLYPH_PX * 0.74}px "Hanken Grotesk", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  for (let d = 1; d <= 9; d++) {
    const m = ctx.measureText(String(d));
    const x = (((d - 1) % COLUMNS) + 0.5) * GLYPH_PX;
    const y = (Math.floor((d - 1) / COLUMNS) + 0.5) * GLYPH_PX;
    ctx.fillText(String(d), x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  }
}

/** Texture rectangle of a digit: [left, bottom, right, top]. */
export function glyphUv(digit: number): readonly [number, number, number, number] {
  const col = (digit - 1) % COLUMNS;
  const row = Math.floor((digit - 1) / COLUMNS);
  return [col / COLUMNS, 1 - (row + 1) / COLUMNS, (col + 1) / COLUMNS, 1 - row / COLUMNS];
}

function createAtlas(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = GLYPH_PX * COLUMNS;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  drawGlyphs(ctx);
  const texture = new CanvasTexture(canvas);
  texture.anisotropy = 8;
  return texture;
}

const atlas = createAtlas();

/**
 * White-on-black digits used as an alpha map: the colour comes from the vertices,
 * so changing a digit or its colour never re-uploads a texture.
 */
export const glyphMaterial = new MeshBasicMaterial({
  alphaMap: atlas,
  vertexColors: true,
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});

/** Resolves once the digits have been redrawn in the web font (or it failed to load). */
export const glyphsReady: Promise<void> = document.fonts
  .load(`700 ${GLYPH_PX}px "Hanken Grotesk"`, "123456789")
  .then(
    () => {
      const ctx = (atlas.image as HTMLCanvasElement).getContext("2d");
      if (ctx) drawGlyphs(ctx);
      atlas.needsUpdate = true;
    },
    () => undefined,
  );
