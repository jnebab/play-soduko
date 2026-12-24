import { useCallback, useEffect, useState } from "react";
import type { Difficulty } from "@sudoku/engine";
import { Home } from "./ui/Home.js";
import { preload3D } from "./ui/lazy3d.js";
import { useViewMode } from "./ui/viewMode.js";
import { SoloGame } from "./solo/SoloGame.js";
import { activeMatch } from "./arena/activeMatch.js";
import { ArenaGame, type ArenaIntent } from "./arena/ArenaGame.js";

type Theme = "light" | "dark";

type Route =
  | { view: "home" }
  | { view: "solo"; difficulty: Difficulty; nonce: number }
  | { view: "arena"; intent: ArenaIntent };

/** A reload in the middle of a match goes straight back into it. */
function initialRoute(): Route {
  const matchId = activeMatch();
  return matchId === null
    ? { view: "home" }
    : { view: "arena", intent: { kind: "resume", matchId } };
}

export function App() {
  const [theme, setTheme] = useState<Theme>("light");
  const [view, toggleView] = useViewMode();
  const [route, setRoute] = useState<Route>(initialRoute);

  // Have the 3D board ready by the time a difficulty has been picked.
  useEffect(() => {
    if (view === "3d") preload3D();
  }, [view]);

  const toggleTheme = useCallback(() => setTheme((t) => (t === "light" ? "dark" : "light")), []);
  const goHome = useCallback(() => setRoute({ view: "home" }), []);

  const wide = route.view === "arena";

  return (
    <div className="root" data-theme={theme}>
      <div className={"app" + (wide ? " wide" : "")}>
        {route.view === "home" && (
          <Home
            theme={theme}
            onToggleTheme={toggleTheme}
            view={view}
            onToggleView={toggleView}
            onStartSolo={(difficulty) => setRoute({ view: "solo", difficulty, nonce: 0 })}
            onQuickMatch={(difficulty) =>
              setRoute({ view: "arena", intent: { kind: "queue", difficulty } })
            }
            onJoinRoom={(code) => setRoute({ view: "arena", intent: { kind: "room", code } })}
          />
        )}

        {route.view === "solo" && (
          <SoloGame
            key={`${route.difficulty}-${route.nonce}`}
            difficulty={route.difficulty}
            theme={theme}
            onToggleTheme={toggleTheme}
            view={view}
            onToggleView={toggleView}
            onExit={goHome}
            onPlayAgain={() =>
              setRoute({ view: "solo", difficulty: route.difficulty, nonce: route.nonce + 1 })
            }
          />
        )}

        {route.view === "arena" && (
          <ArenaGame
            intent={route.intent}
            theme={theme}
            onToggleTheme={toggleTheme}
            view={view}
            onToggleView={toggleView}
            onExit={goHome}
          />
        )}
      </div>
    </div>
  );
}
