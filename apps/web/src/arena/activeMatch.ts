/**
 * The match this tab is racing in, so a page reload can walk straight back into
 * it. Per tab on purpose: a second tab must not take over the first one's seat.
 */
const KEY = "sudoku.match";

export function activeMatch(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setActiveMatch(matchId: string | null): void {
  try {
    if (matchId === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, matchId);
  } catch {
    /* ignore storage errors */
  }
}
