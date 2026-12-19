// localStorage can throw inside some sandboxes, so every call is guarded.
const PREFIX = "paper-plane:";

export const store = {
  get(key: string): string | null {
    try { return localStorage.getItem(PREFIX + key); } catch { return null; }
  },
  set(key: string, value: string) {
    try { localStorage.setItem(PREFIX + key, value); } catch { /* not available */ }
  },
};
