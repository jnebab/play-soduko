import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
} from "three";
import type { Palette } from "./palette.js";
import {
  BOX_GAP,
  createBlockMaterial,
  glyphMaterial,
  glyphsReady,
  glyphUv,
  groundMaterial,
  ringGeometry,
  TILE_DEPTH,
  tileGeometry,
  tileMaterial,
  TRAY_DEPTH,
  TRAY_SIZE,
  trayGeometry,
} from "./resources.js";
import { getStage, type View } from "./stage.js";
import type { Tile } from "./tiles.js";

export interface BoardSceneOptions {
  /** camera angle away from straight-down, in radians */
  tilt: number;
  shadowMapSize: number;
}

const CELLS = 81;
const QUADS_PER_CELL = 10; // one digit + nine notes
const DIGIT_HALF = 0.45;
const NOTE_HALF = 0.165;
const NOTE_PITCH = 0.27;

const FOV = 13;
const MAX_YAW = 0.6;
const MAX_PITCH = 0.42;
const HOVER_LIFT = 0.05;
const SHAKE_SECONDS = 0.5;
/** this many cells changing at once is a deal, not a move: ripple it outward */
const DEAL_THRESHOLD = 12;
const DEAL_STAGGER = 0.045;

/** A slightly bouncy spring for tiles, a stiffer one for the camera's return. */
const TILE_SPRING = { stiffness: 420, damping: 25 };
const CAMERA_SPRING = { stiffness: 150, damping: 21 };
const SUBSTEP = 1 / 120;

interface Cell {
  readonly x: number;
  readonly z: number;
  /** height of the tile's top, and its velocity */
  y: number;
  vy: number;
  /** digit size, 0 = hidden, and its velocity */
  size: number;
  vsize: number;
  /** digit currently printed; outlives an erase so it can shrink away */
  digit: number;
  readonly body: Color;
  readonly ink: Color;
  /** seconds left before this cell starts reacting to its new target */
  delay: number;
  /** seconds of shake left */
  shake: number;
}

const axis = (i: number): number => i - 4 + (Math.floor(i / 3) - 1) * BOX_GAP;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function near(a: Color, b: Color): boolean {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.004;
}

export class BoardScene implements View {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 100);

  private readonly cells: Cell[];
  private readonly bodies = new InstancedMesh(tileGeometry, tileMaterial, CELLS);
  private readonly glyphs = new BufferGeometry();
  private readonly glyphPosition: BufferAttribute;
  private readonly glyphColor: BufferAttribute;
  private readonly glyphTexture: BufferAttribute;
  private readonly tray = new Mesh(trayGeometry, new MeshLambertMaterial());
  private readonly ring = new Mesh(ringGeometry, createBlockMaterial());
  private readonly ground = new Mesh(new PlaneGeometry(60, 60), groundMaterial);
  private readonly sun = new DirectionalLight(0xffffff, 1.4);

  private tiles: Tile[] = [];
  private palette: Palette | null = null;
  private hover: number | null = null;
  private readonly motion = matchMedia("(prefers-reduced-motion: reduce)");
  private disposed = false;

  private readonly tilt: number;
  private yaw = 0;
  private vyaw = 0;
  private pitch = 0;
  private vpitch = 0;
  private dragging = false;

  private readonly matrix = new Matrix4();
  private readonly raycaster = new Raycaster();

  constructor(
    readonly canvas: HTMLCanvasElement,
    { tilt, shadowMapSize }: BoardSceneOptions,
  ) {
    this.tilt = tilt;
    this.cells = Array.from({ length: CELLS }, (_, i) => ({
      x: axis(i % 9),
      z: axis(Math.floor(i / 9)),
      y: 0,
      vy: 0,
      size: 0,
      vsize: 0,
      digit: 0,
      body: new Color(),
      ink: new Color(),
      delay: 0,
      shake: 0,
    }));

    this.bodies.castShadow = this.bodies.receiveShadow = true;
    this.bodies.frustumCulled = false;
    this.bodies.instanceMatrix.setUsage(DynamicDrawUsage);

    const vertices = CELLS * QUADS_PER_CELL * 4;
    this.glyphPosition = new BufferAttribute(new Float32Array(vertices * 3), 3);
    this.glyphColor = new BufferAttribute(new Float32Array(vertices * 3), 3);
    this.glyphTexture = new BufferAttribute(new Float32Array(vertices * 2), 2);
    for (const a of [this.glyphPosition, this.glyphColor, this.glyphTexture]) {
      a.setUsage(DynamicDrawUsage);
    }
    this.buildGlyphs();
    const glyphMesh = new Mesh(this.glyphs, glyphMaterial);
    glyphMesh.frustumCulled = false;

    this.tray.position.y = -TRAY_DEPTH / 2;
    this.tray.receiveShadow = this.tray.castShadow = true;
    this.ring.visible = false;
    this.ring.castShadow = true;
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -TRAY_DEPTH;
    this.ground.receiveShadow = true;

    // Hemisphere + sun add up to π on an upward face, which makes a tile's top
    // come out at its palette colour; the sides fall off darker.
    const sky = new HemisphereLight(0xffffff, 0x8a8275, 1.85);
    this.sun.position.set(-4, 14, -3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    this.sun.shadow.radius = 5;
    this.sun.shadow.normalBias = 0.03;
    const reach = TRAY_SIZE * 0.78;
    Object.assign(this.sun.shadow.camera, {
      left: -reach,
      right: reach,
      top: reach,
      bottom: -reach,
      near: 4,
      far: 30,
    });

    this.scene.add(this.bodies, glyphMesh, this.tray, this.ring, this.ground, sky, this.sun);
    getStage().add(this);
    void glyphsReady.then(() => this.invalidate());
  }

  /* -------------------------------- inputs -------------------------------- */

  setPalette(palette: Palette): void {
    const first = this.palette === null;
    this.palette = palette;
    this.tray.material.color.copy(palette.tray);
    this.ring.material.color.copy(palette.ring);
    if (first) {
      for (const c of this.cells) {
        c.body.copy(palette.surface.paper);
        c.ink.copy(palette.ink.ink);
      }
    }
    this.invalidate();
  }

  setTiles(tiles: Tile[]): void {
    const before = this.tiles;
    this.tiles = tiles;
    const changed = tiles.filter((t, i) => t.height !== before[i]?.height).length;
    const deal = changed >= DEAL_THRESHOLD;

    tiles.forEach((tile, i) => {
      const cell = this.cells[i];
      if (!cell) return;
      cell.delay = deal ? Math.hypot(cell.x, cell.z) * DEAL_STAGGER : 0;
      if (tile.wrong && !before[i]?.wrong) cell.shake = SHAKE_SECONDS;
      if (tile.digit && tile.digit !== cell.digit) {
        cell.digit = tile.digit;
        cell.size = 0;
        if (this.palette) cell.ink.copy(this.palette.ink[tile.ink]);
        this.printDigit(i, tile.digit);
      }
    });
    this.invalidate();
  }

  setHover(index: number | null): void {
    if (index === this.hover) return;
    this.hover = index;
    this.invalidate();
  }

  /** Size of the canvas in CSS pixels. */
  resize(width: number, height: number, pixelRatio: number): void {
    const ratio = Math.min(pixelRatio, 2);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.placeCamera();
    this.invalidate();
  }

  /** Swing the camera while a drag is in progress; it eases back on release. */
  peek(yaw: number, pitch: number): void {
    this.dragging = true;
    this.yaw = clamp(yaw, -MAX_YAW, MAX_YAW);
    this.pitch = clamp(pitch, -MAX_PITCH, MAX_PITCH);
    this.vyaw = this.vpitch = 0;
    this.invalidate();
  }

  release(): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.invalidate();
  }

  /** The cell under a point given in 0..1 canvas coordinates. */
  pick(u: number, v: number): number | null {
    this.raycaster.setFromCamera(new Vector2(u * 2 - 1, 1 - v * 2), this.camera);
    const { ray } = this.raycaster;
    const half = 0.5 + BOX_GAP / 2; // reach into the gaps so no tap falls between tiles
    const hit = new Vector3();
    const box = new Box3();
    let best: number | null = null;
    let bestDistance = Infinity;
    this.cells.forEach((c, i) => {
      box.min.set(c.x - half, -0.1, c.z - half);
      box.max.set(c.x + half, c.y, c.z + half);
      if (!ray.intersectBox(box, hit)) return;
      const distance = hit.distanceTo(ray.origin);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    });
    return best;
  }

  dispose(): void {
    this.disposed = true;
    getStage().remove(this);
    this.bodies.dispose();
    this.glyphs.dispose();
    this.tray.material.dispose();
    this.ring.material.dispose();
    this.ground.geometry.dispose();
    this.sun.dispose();
  }

  private invalidate(): void {
    if (!this.disposed) getStage().invalidate(this);
  }

  /* ------------------------------- animation ------------------------------ */

  step(dt: number): boolean {
    const { palette } = this;
    if (!palette) return false;
    const snap = this.motion.matches;
    let moving = false;

    const cameraMoving = this.stepCamera(dt, snap);
    if (cameraMoving) moving = true;

    let selected: Cell | null = null;
    this.cells.forEach((cell, i) => {
      const tile = this.tiles[i];
      if (!tile) return;
      if (tile.selected) selected = cell;

      const y = tile.height + (this.hover === i && !tile.selected ? HOVER_LIFT : 0);
      const size = tile.digit ? 1 : 0;
      const body = palette.surface[tile.surface];
      const ink = palette.ink[tile.ink];

      if (snap) {
        cell.y = y;
        cell.size = size;
        cell.vy = cell.vsize = cell.delay = cell.shake = 0;
        cell.body.copy(body);
        cell.ink.copy(ink);
      } else if (cell.delay > 0) {
        cell.delay -= dt;
        moving = true;
      } else if (this.stepCell(cell, dt, y, size, body, ink)) {
        moving = true;
      }
      this.writeCell(i, cell, tile, palette);
    });

    this.placeRing(selected);
    this.bodies.instanceMatrix.needsUpdate = true;
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    this.glyphPosition.needsUpdate = true;
    this.glyphColor.needsUpdate = true;
    return moving;
  }

  private stepCell(c: Cell, dt: number, y: number, size: number, body: Color, ink: Color): boolean {
    const { stiffness, damping } = TILE_SPRING;
    for (let t = dt; t > 1e-6; t -= SUBSTEP) {
      const h = Math.min(t, SUBSTEP);
      c.vy += ((y - c.y) * stiffness - c.vy * damping) * h;
      c.y += c.vy * h;
      c.vsize += ((size - c.size) * stiffness - c.vsize * damping) * h;
      c.size = Math.max(0, c.size + c.vsize * h);
    }
    c.shake = Math.max(0, c.shake - dt);
    const blend = 1 - Math.exp(-dt * 20);
    c.body.lerp(body, blend);
    c.ink.lerp(ink, blend);

    const resting =
      c.shake === 0 &&
      Math.abs(y - c.y) + Math.abs(size - c.size) < 0.002 &&
      Math.abs(c.vy) + Math.abs(c.vsize) < 0.02 &&
      near(c.body, body) &&
      near(c.ink, ink);
    if (!resting) return true;
    c.y = y;
    c.size = size;
    c.vy = c.vsize = 0;
    c.body.copy(body);
    c.ink.copy(ink);
    return false;
  }

  private stepCamera(dt: number, snap: boolean): boolean {
    if (this.dragging) {
      this.placeCamera();
      return false; // the next pointermove invalidates again
    }
    if (this.yaw === 0 && this.pitch === 0) return false;
    const { stiffness, damping } = CAMERA_SPRING;
    for (let t = dt; t > 1e-6; t -= SUBSTEP) {
      const h = Math.min(t, SUBSTEP);
      this.vyaw += (-this.yaw * stiffness - this.vyaw * damping) * h;
      this.yaw += this.vyaw * h;
      this.vpitch += (-this.pitch * stiffness - this.vpitch * damping) * h;
      this.pitch += this.vpitch * h;
    }
    const still =
      Math.abs(this.yaw) + Math.abs(this.pitch) < 0.001 &&
      Math.abs(this.vyaw) + Math.abs(this.vpitch) < 0.01;
    if (snap || still) this.yaw = this.pitch = this.vyaw = this.vpitch = 0;
    this.placeCamera();
    return this.yaw !== 0 || this.pitch !== 0;
  }

  /* -------------------------------- drawing ------------------------------- */

  private writeCell(i: number, c: Cell, tile: Tile, palette: Palette): void {
    const t = SHAKE_SECONDS - c.shake;
    const x = c.x + (c.shake > 0 ? Math.sin(t * 46) * Math.exp(-t * 7) * 0.09 : 0);
    this.matrix.makeTranslation(x, c.y - TILE_DEPTH / 2, c.z);
    this.bodies.setMatrixAt(i, this.matrix);
    this.bodies.setColorAt(i, c.body);

    const quad = i * QUADS_PER_CELL;
    this.writeQuad(quad, x, c.y, c.z, DIGIT_HALF * c.size, c.ink);
    for (let n = 1; n <= 9; n++) {
      const shown = tile.notes.includes(n);
      this.writeQuad(
        quad + n,
        x + (((n - 1) % 3) - 1) * NOTE_PITCH,
        c.y,
        c.z + (Math.floor((n - 1) / 3) - 1) * NOTE_PITCH,
        shown ? NOTE_HALF : 0,
        palette.note,
      );
    }
  }

  private writeQuad(quad: number, x: number, y: number, z: number, half: number, color: Color): void {
    const v = quad * 4;
    this.glyphPosition.setXYZ(v, x - half, y, z + half);
    this.glyphPosition.setXYZ(v + 1, x + half, y, z + half);
    this.glyphPosition.setXYZ(v + 2, x + half, y, z - half);
    this.glyphPosition.setXYZ(v + 3, x - half, y, z - half);
    for (let k = 0; k < 4; k++) this.glyphColor.setXYZ(v + k, color.r, color.g, color.b);
  }

  private printQuad(quad: number, digit: number): void {
    const [left, bottom, right, top] = glyphUv(digit);
    const v = quad * 4;
    this.glyphTexture.setXY(v, left, bottom);
    this.glyphTexture.setXY(v + 1, right, bottom);
    this.glyphTexture.setXY(v + 2, right, top);
    this.glyphTexture.setXY(v + 3, left, top);
    this.glyphTexture.needsUpdate = true;
  }

  private printDigit(i: number, digit: number): void {
    this.printQuad(i * QUADS_PER_CELL, digit);
  }

  private buildGlyphs(): void {
    const index: number[] = [];
    for (let i = 0; i < CELLS; i++) {
      for (let n = 1; n <= 9; n++) this.printQuad(i * QUADS_PER_CELL + n, n);
    }
    for (let q = 0; q < CELLS * QUADS_PER_CELL; q++) {
      const v = q * 4;
      index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    this.glyphs.setIndex(index);
    this.glyphs.setAttribute("position", this.glyphPosition);
    this.glyphs.setAttribute("color", this.glyphColor);
    this.glyphs.setAttribute("uv", this.glyphTexture);
  }

  private placeRing(cell: Cell | null): void {
    this.ring.visible = cell !== null;
    if (cell) this.ring.position.set(cell.x, cell.y - 0.05 - TILE_DEPTH / 2, cell.z);
  }

  /** Back the camera off until the whole tray fits, then centre it in the canvas. */
  private placeCamera(): void {
    const { width, height } = this.canvas;
    if (!width || !height) return;
    const { camera } = this;
    const aspect = width / height;
    const tilt = clamp(this.tilt + this.pitch, 0.06, 1.15);
    const toCamera = new Vector3(
      Math.sin(this.yaw) * Math.sin(tilt),
      Math.cos(tilt),
      Math.cos(this.yaw) * Math.sin(tilt),
    );
    const right = new Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const up = toCamera.clone().cross(right);
    const tan = Math.tan((FOV * Math.PI) / 360);

    const corners: { x: number; y: number; toward: number }[] = [];
    const reach = TRAY_SIZE / 2;
    for (const x of [-reach, reach]) {
      for (const y of [-TRAY_DEPTH, 0.4]) {
        for (const z of [-reach, reach]) {
          const p = new Vector3(x, y, z);
          corners.push({ x: p.dot(right), y: p.dot(up), toward: p.dot(toCamera) });
        }
      }
    }
    const bounds = (distance: number) => {
      const xs = corners.map((c) => c.x / ((distance - c.toward) * tan * aspect));
      const ys = corners.map((c) => c.y / ((distance - c.toward) * tan));
      return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        bottom: Math.min(...ys),
        top: Math.max(...ys),
      };
    };

    let lo = 10;
    let hi = 160;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      const b = bounds(mid);
      if ((b.right - b.left) / 2 > 0.97 || (b.top - b.bottom) / 2 > 0.95) lo = mid;
      else hi = mid;
    }
    const b = bounds(hi);

    camera.near = hi - 9.5;
    camera.far = hi + 30;
    camera.aspect = aspect;
    camera.position.copy(toCamera).multiplyScalar(hi);
    camera.up.copy(up);
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(
      width,
      height,
      ((b.left + b.right) / 4) * width,
      (-(b.top + b.bottom) / 4) * height,
      width,
      height,
    );
    camera.updateMatrixWorld();
  }
}
