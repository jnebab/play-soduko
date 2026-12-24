import { PCFShadowMap, WebGLRenderer, type Camera, type Scene } from "three";

/** Something the stage can draw into its own <canvas>. */
export interface View {
  readonly canvas: HTMLCanvasElement;
  readonly scene: Scene;
  readonly camera: Camera;
  /** Advance animations by dt seconds. Return true while anything is still moving. */
  step(dt: number): boolean;
}

const MAX_DT = 1 / 20;

/**
 * One WebGL context shared by every board on the page, copied into each view's
 * 2D canvas. An arena match shows up to four boards; a context each would be
 * slow to start and mobile browsers cap how many can be alive.
 *
 * Nothing runs while the boards are at rest: a frame is only requested after
 * invalidate(), and the loop stops as soon as every view reports it has settled.
 */
class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly views = new Set<View>();
  private readonly dirty = new Set<View>();
  private raf = 0;
  private last = 0;
  private width = 0;
  private height = 0;

  constructor() {
    // Throws when WebGL is unavailable; GameBoard catches that and shows the 2D board.
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(1); // views size their canvases in device pixels
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setScissorTest(true);
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      for (const view of this.views) this.invalidate(view);
    });
  }

  add(view: View): void {
    this.views.add(view);
    this.invalidate(view);
  }

  remove(view: View): void {
    this.views.delete(view);
    this.dirty.delete(view);
  }

  invalidate(view: View): void {
    if (!this.views.has(view)) return;
    this.dirty.add(view);
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    const dt = this.last ? Math.min((now - this.last) / 1000, MAX_DT) : 1 / 60;
    for (const view of [...this.dirty]) {
      const moving = view.step(dt);
      this.draw(view);
      if (!moving) this.dirty.delete(view);
    }
    const more = this.dirty.size > 0;
    this.last = more ? now : 0;
    this.raf = more ? requestAnimationFrame(this.frame) : 0;
  };

  private draw(view: View): void {
    const { width, height } = view.canvas;
    const target = view.canvas.getContext("2d");
    // While the context is lost, leave the last good picture on screen.
    if (!target || !width || !height || this.renderer.getContext().isContextLost()) return;

    if (width > this.width || height > this.height) {
      this.width = Math.max(width, this.width);
      this.height = Math.max(height, this.height);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.renderer.setViewport(0, 0, width, height);
    this.renderer.setScissor(0, 0, width, height);
    this.renderer.render(view.scene, view.camera);

    // GL's origin is bottom-left, the 2D canvas's is top-left.
    target.clearRect(0, 0, width, height);
    target.drawImage(
      this.renderer.domElement,
      0, this.height - height, width, height,
      0, 0, width, height,
    );
  }
}

let stage: Stage | null = null;

/** Lives for the whole page, so compiled shaders are reused from game to game. */
export function getStage(): Stage {
  stage ??= new Stage();
  return stage;
}
