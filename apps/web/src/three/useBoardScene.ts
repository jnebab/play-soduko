import { useEffect, useRef, type RefObject } from "react";
import { BoardScene, type BoardSceneOptions } from "./BoardScene.js";
import { readPalette } from "./palette.js";
import type { Tile } from "./tiles.js";

/** Owns a BoardScene for the lifetime of a <canvas> and keeps it fed. */
export function useBoardScene(
  tiles: Tile[],
  theme: string,
  options: BoardSceneOptions,
): { canvasRef: RefObject<HTMLCanvasElement | null>; sceneRef: RefObject<BoardScene | null> } {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<BoardScene | null>(null);
  const optionsRef = useRef(options); // fixed for the life of the scene

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = new BoardScene(canvas, optionsRef.current);
    sceneRef.current = scene;
    const observer = new ResizeObserver(() => {
      scene.resize(canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (canvasRef.current) sceneRef.current?.setPalette(readPalette(canvasRef.current));
  }, [theme]);

  useEffect(() => {
    sceneRef.current?.setTiles(tiles);
  }, [tiles]);

  return { canvasRef, sceneRef };
}
