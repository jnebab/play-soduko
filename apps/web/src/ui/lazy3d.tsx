import { Component, lazy, Suspense, type ReactNode } from "react";

/** three.js lives in its own chunk, so only players who use the 3D view download it. */
const load = () => import("../three/index.js");

export const Board3D = lazy(() => load().then((m) => ({ default: m.Board3D })));
export const Shadow3D = lazy(() => load().then((m) => ({ default: m.Shadow3D })));

/** Fetch the chunk ahead of time. A failure here is harmless: Or2D handles it later. */
export function preload3D(): void {
  load().catch(() => undefined);
}

interface Or2DProps {
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * Shows the 2D version while the 3D chunk loads, and keeps showing it if the
 * chunk can't be fetched or the device has no WebGL. The game is never blocked.
 */
export class Or2D extends Component<Or2DProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    console.warn("3D board unavailable, using the 2D board instead.", error);
  }

  override render(): ReactNode {
    const { fallback, children } = this.props;
    return this.state.failed ? fallback : <Suspense fallback={fallback}>{children}</Suspense>;
  }
}
