import { useEffect, useState } from "react";
import { formatTime, type ShadowProgress } from "@sudoku/engine";
import { I, Svg } from "../icons.js";
import { Controls } from "../ui/Controls.js";
import { GameBoard } from "../ui/GameBoard.js";
import { NumberPad } from "../ui/NumberPad.js";
import { ViewToggle } from "../ui/ViewToggle.js";
import type { ViewMode } from "../ui/viewMode.js";
import { ArenaResults } from "./ArenaResults.js";
import { ShadowBoard } from "./ShadowBoard.js";
import { useArena, type ArenaIntent } from "./useArena.js";

export type { ArenaIntent };

export interface ArenaGameProps {
  intent: ArenaIntent;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  view: ViewMode;
  onToggleView: () => void;
  onExit: () => void;
}

/** Re-renders on an interval so the live clock ticks. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function ArenaGame({
  intent,
  theme,
  onToggleTheme,
  view,
  onToggleView,
  onExit,
}: ArenaGameProps) {
  const a = useArena(intent);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const playing = a.phase === "playing";
  const now = useNow(playing);

  const startTs = a.context.startTs;
  const elapsedMs = playing && startTs != null ? Math.max(0, now + a.serverOffset - startTs) : 0;

  const leave = (): void => {
    a.leave();
    onExit();
  };

  if (a.phase === "failed") {
    const wasInMatch = intent.kind === "resume" || startTs != null;
    return (
      <div className="lobby">
        <h2>{wasInMatch ? "Match ended" : "Couldn’t start"}</h2>
        <p>{a.context.error ?? "Connection error"}</p>
        <button type="button" className="primary" onClick={onExit}>
          Back to menu
        </button>
      </div>
    );
  }

  if (a.phase === "finished") {
    return (
      <ArenaResults
        results={a.context.results}
        players={a.context.players}
        youId={a.context.youId}
        onExit={onExit}
      />
    );
  }

  if (a.phase === "connecting" || a.phase === "queue") {
    return (
      <div className="lobby">
        <div className="spinner" />
        <h2>{LOBBY_TITLE[intent.kind]}</h2>
        <p>
          {a.conn === "open"
            ? intent.kind === "resume"
              ? "Picking up where you left off…"
              : "Waiting for another player…"
            : a.conn === "connecting"
              ? "Connecting…"
              : "Reconnecting…"}
        </p>
        {intent.kind === "room" && <div className="code-chip">{intent.code}</div>}
        <button type="button" className="ghost" onClick={leave} style={{ maxWidth: 200 }}>
          Cancel
        </button>
      </div>
    );
  }

  // countdown or playing → show the board
  return (
    <div className="arena">
      <header className="ghead">
        <button
          type="button"
          className="icon-btn"
          aria-label="Leave match"
          onClick={() => setConfirmLeave(true)}
        >
          <Svg d={I.back} />
        </button>
        <div className="gtitle">Arena{a.context.difficulty ? ` · ${a.context.difficulty}` : ""}</div>
        <div className="hgroup">
          <ViewToggle view={view} onToggle={onToggleView} />
          <button type="button" className="icon-btn" onClick={onToggleTheme}>
            <Svg d={theme === "light" ? I.moon : I.sun} />
          </button>
        </div>
      </header>

      {a.conn !== "open" && (
        <div className="err-banner" role="status">
          Connection lost. Reconnecting… your moves are kept.
        </div>
      )}

      <div className="stats">
        <div className="stat">
          <div className="k">Mistakes</div>
          <div className={"v" + (a.mistakes ? " warn" : "")}>{a.mistakes}</div>
        </div>
        <div className="stat">
          <div className="k">Filled</div>
          <div className="v acc">{a.filled}/81</div>
        </div>
        <div className="stat">
          <div className="k">Time</div>
          <div className="v">{formatTime(Math.floor(elapsedMs / 1000))}</div>
        </div>
      </div>

      <div className="arena-body">
        <div className="board-pad">
          <GameBoard
            view={view}
            theme={theme}
            board={a.board}
            notes={a.notes}
            given={a.given}
            hintSet={EMPTY_SET}
            conflicts={a.conflicts}
            sel={a.sel}
            onSelect={a.select}
          />
          {confirmLeave && (
            <div className="overlay" role="alertdialog" aria-label="Leave the match?">
              <div className="ov-card">
                <div className="ov-ask">Leave the match?</div>
                <div className="ov-sub">It counts as a loss</div>
                <button type="button" className="primary" onClick={() => setConfirmLeave(false)}>
                  Keep playing
                </button>
                <button type="button" className="ghost" onClick={leave}>
                  Leave
                </button>
              </div>
            </div>
          )}
          {a.phase === "countdown" && !confirmLeave && (
            <div className="overlay">
              <div className="ov-card">
                <div className="count-num">
                  {a.context.secondsLeft > 0 ? a.context.secondsLeft : "GO"}
                </div>
                <div className="ov-sub">Get ready</div>
              </div>
            </div>
          )}
        </div>

        <div className="opp-panels">
          {a.opponents.length === 0 && (
            <div className="opp">
              <div className="opp-meta">
                <span>Waiting for opponent progress…</span>
              </div>
            </div>
          )}
          {a.opponents.map((o: ShadowProgress) => {
            const p = a.context.players.find((pl) => pl.id === o.playerId);
            return (
              <ShadowBoard
                key={o.playerId}
                progress={o}
                handle={p?.handle ?? "Opponent"}
                rating={p?.rating}
                online
                view={view}
                theme={theme}
              />
            );
          })}
        </div>
      </div>

      <div className="tools">
        <Controls
          notesMode={a.notesMode}
          canUndo={false}
          onUndo={NOOP}
          onErase={a.erase}
          onToggleNotes={a.toggleNotes}
        />
        <NumberPad remaining={a.remaining} notesMode={a.notesMode} onPick={a.place} />
      </div>
    </div>
  );
}

const LOBBY_TITLE: Record<ArenaIntent["kind"], string> = {
  queue: "Finding a match",
  room: "Joining room",
  resume: "Rejoining your match",
};
const EMPTY_SET = new Set<number>();
const NOOP = (): void => {};
