/** Persistent anonymous identity for arena play (MVP auth). */
export interface Identity {
  /**
   * Secret: whoever holds it can play as this player, so it goes to the server
   * and nowhere else. Other players see an id the server derives from it.
   */
  key: string;
  handle: string;
}

const STORAGE_KEY = "sudoku.identity";

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function stored(): Partial<Identity> {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {}) as Partial<Identity>;
  } catch {
    return {};
  }
}

export function getIdentity(): Identity {
  const saved = stored();
  const identity: Identity = {
    // Older versions stored an `id` that was shown to opponents: never reuse it.
    key: saved.key ?? randomKey(),
    handle: saved.handle ?? `Player-${Math.floor(1000 + Math.random() * 9000)}`,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    /* ignore storage errors */
  }
  return identity;
}
