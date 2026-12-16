// Per-computer preferences kept in the webview's local storage. Storage can be unavailable or
// cleared; every read falls back to a default and every write is best effort.

const PREFIX = "hazid.";

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function store(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Not persisted; the value still applies to this session.
  }
}

export interface Preferences {
  /** Write the study to its file automatically after edits. */
  autosave: boolean;
  /** Seconds of inactivity before an autosave. */
  autosaveDelay: number;
  /** Name recorded in the change log. */
  author: string;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
}

export const DEFAULT_PREFERENCES: Preferences = {
  autosave: true,
  autosaveDelay: 5,
  author: "",
  sidebarCollapsed: false,
  sidebarWidth: 240,
};

export const loadPreferences = (): Preferences => ({ ...DEFAULT_PREFERENCES, ...load<Partial<Preferences>>("prefs", {}) });
export const savePreferences = (p: Preferences) => store("prefs", p);
