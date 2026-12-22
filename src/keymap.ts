// Keyboard shortcuts: the command list, the user's bindings and matching key events to them.
//
// A binding is written like "Mod+Shift+S": modifiers first (Mod = ⌘ on macOS and Ctrl elsewhere,
// Ctrl = the Control key on macOS, Alt, Shift), then one key. Letters and digits are read from the
// physical key, so shortcuts keep working with Alt held on macOS and on any keyboard layout.
import { load, store } from "./settings";

export type Scope = "global" | "worksheet";

export interface Command {
  id: string;
  label: string;
  group: string;
  scope: Scope;
  /** Default bindings; the first one is shown in menus and tooltips. */
  keys: string[];
  /** Also listed in the native menu, which receives the accelerator. */
  menu?: boolean;
}

export const COMMANDS: Command[] = [
  { id: "new", label: "New study", group: "File", scope: "global", keys: ["Mod+N"], menu: true },
  { id: "open", label: "Open study", group: "File", scope: "global", keys: ["Mod+O"], menu: true },
  { id: "save", label: "Save", group: "File", scope: "global", keys: ["Mod+S"], menu: true },
  { id: "save-as", label: "Save as", group: "File", scope: "global", keys: ["Mod+Shift+S"], menu: true },
  { id: "export", label: "Export to Excel", group: "File", scope: "global", keys: ["Mod+E"], menu: true },

  { id: "undo", label: "Undo", group: "Edit", scope: "global", keys: ["Mod+Z"], menu: true },
  { id: "redo", label: "Redo", group: "Edit", scope: "global", keys: ["Mod+Shift+Z", "Mod+Y"], menu: true },
  { id: "shortcuts", label: "Show keyboard shortcuts", group: "Edit", scope: "global", keys: ["Mod+K"], menu: true },

  { id: "view-dashboard", label: "Dashboard", group: "Go to", scope: "global", keys: ["Mod+0"], menu: true },
  { id: "view-study", label: "Study details", group: "Go to", scope: "global", keys: ["Mod+1"], menu: true },
  { id: "view-landscape", label: "Risk landscape", group: "Go to", scope: "global", keys: ["Mod+2"], menu: true },
  { id: "view-actions", label: "Action register", group: "Go to", scope: "global", keys: ["Mod+3"], menu: true },
  { id: "view-map", label: "Risk map", group: "Go to", scope: "global", keys: ["Mod+4"], menu: true },
  { id: "view-pids", label: "P&IDs", group: "Go to", scope: "global", keys: ["Mod+5"], menu: true },
  { id: "view-history", label: "History and versions", group: "Go to", scope: "global", keys: ["Mod+6"], menu: true },
  { id: "view-registers", label: "Traceability (codes and where they are used)", group: "Go to", scope: "global", keys: ["Mod+9"], menu: true },
  { id: "db-open", label: "Risk database", group: "Go to", scope: "global", keys: ["Mod+7"], menu: true },
  { id: "mx-default", label: "Risk matrix", group: "Go to", scope: "global", keys: ["Mod+8"], menu: true },
  { id: "next-node", label: "Next node", group: "Go to", scope: "global", keys: ["Mod+Alt+ArrowDown"], menu: true },
  { id: "prev-node", label: "Previous node", group: "Go to", scope: "global", keys: ["Mod+Alt+ArrowUp"], menu: true },

  { id: "toggle-sidebar", label: "Show or hide the sidebar", group: "View", scope: "global", keys: ["Mod+B"], menu: true },
  { id: "toggle-theme", label: "Toggle dark mode", group: "View", scope: "global", keys: ["Mod+Shift+D"], menu: true },

  { id: "ws-next-cell", label: "Next cell", group: "Worksheet", scope: "worksheet", keys: ["Tab"] },
  { id: "ws-prev-cell", label: "Previous cell", group: "Worksheet", scope: "worksheet", keys: ["Shift+Tab"] },
  { id: "ws-down", label: "Cell below", group: "Worksheet", scope: "worksheet", keys: ["Enter"] },
  { id: "ws-up", label: "Cell above", group: "Worksheet", scope: "worksheet", keys: ["Shift+Enter"] },
  {
    id: "ws-newline",
    label: "New line in this group: another cause, consequence or safeguard (line break in free-text cells)",
    group: "Worksheet",
    scope: "worksheet",
    keys: ["Alt+Enter"],
  },
  { id: "ws-linebreak", label: "Line break in a cell", group: "Worksheet", scope: "worksheet", keys: ["Alt+Shift+Enter"] },
  { id: "ws-cancel", label: "Undo typing in cell", group: "Worksheet", scope: "worksheet", keys: ["Escape"] },
  { id: "ws-add-row", label: "New hazardous scenario (blank line below this scenario group)", group: "Worksheet", scope: "worksheet", keys: ["Mod+Enter"], menu: true },
  {
    id: "ws-continue",
    label: "Another safeguard for this consequence (new line below)",
    group: "Worksheet",
    scope: "worksheet",
    keys: ["Mod+Shift+Enter"],
    menu: true,
  },
  { id: "ws-fill-down", label: "Same as the line above (links the same code, which groups the lines)", group: "Worksheet", scope: "worksheet", keys: ["Mod+D"], menu: true },
  { id: "ws-duplicate", label: "Duplicate row", group: "Worksheet", scope: "worksheet", keys: ["Alt+Shift+ArrowDown"] },
  { id: "ws-move-up", label: "Move row up", group: "Worksheet", scope: "worksheet", keys: ["Alt+ArrowUp"] },
  { id: "ws-move-down", label: "Move row down", group: "Worksheet", scope: "worksheet", keys: ["Alt+ArrowDown"] },
  { id: "ws-delete-row", label: "Delete row", group: "Worksheet", scope: "worksheet", keys: ["Mod+Shift+Backspace"], menu: true },
];

export const COMMAND = new Map(COMMANDS.map((c) => [c.id, c]));

export type KeyMap = Record<string, string[]>;

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const defaultMap = (): KeyMap => Object.fromEntries(COMMANDS.map((c) => [c.id, [...c.keys]]));

/** The user's key map: defaults with their overrides applied. */
export function loadKeyMap(): KeyMap {
  const saved = load<KeyMap>("keymap", {});
  const map = defaultMap();
  for (const [id, keys] of Object.entries(saved)) if (COMMAND.has(id) && Array.isArray(keys)) map[id] = keys;
  return map;
}

/** Stores only the bindings that differ from the defaults, so new defaults reach existing users. */
export function saveKeyMap(map: KeyMap) {
  const overrides: KeyMap = {};
  for (const c of COMMANDS) if (JSON.stringify(map[c.id]) !== JSON.stringify(c.keys)) overrides[c.id] = map[c.id];
  store("keymap", overrides);
}

export const resetKeyMap = () => defaultMap();

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "Shift", "OS", "AltGraph", "CapsLock"]);

/** The binding a key event represents, or null for a lone modifier. */
export function eventToBinding(e: KeyboardEvent | React.KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) key = e.code.slice(6);
  else if (e.code === "NumpadEnter") key = "Enter";
  else if (e.key === " ") key = "Space";
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else key = e.key;
  const parts: string[] = [];
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod) parts.push("Mod");
  if (isMac && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** Puts a binding's modifiers in canonical order, so "Shift+Mod+S" equals "Mod+Shift+S". */
export function normalize(binding: string): string {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const order = ["Mod", "Ctrl", "Alt", "Shift"];
  return [...order.filter((m) => parts.includes(m)), key].join("+");
}

/** Id of the command in `scope` bound to this event. */
export function match(map: KeyMap, e: KeyboardEvent | React.KeyboardEvent, scope: Scope): string | null {
  const b = eventToBinding(e);
  if (!b) return null;
  for (const c of COMMANDS) if (c.scope === scope && map[c.id]?.some((k) => normalize(k) === b)) return c.id;
  return null;
}

const KEY_LABELS: Record<string, [mac: string, other: string]> = {
  ArrowUp: ["↑", "Up"],
  ArrowDown: ["↓", "Down"],
  ArrowLeft: ["←", "Left"],
  ArrowRight: ["→", "Right"],
  Enter: ["↩", "Enter"],
  Backspace: ["⌫", "Backspace"],
  Delete: ["⌦", "Del"],
  Escape: ["Esc", "Esc"],
  Tab: ["⇥", "Tab"],
  Space: ["Space", "Space"],
};

/** Human-readable binding: "⌘⇧S" on macOS, "Ctrl+Shift+S" elsewhere. */
export function formatBinding(binding: string): string {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const label = KEY_LABELS[key]?.[isMac ? 0 : 1] ?? key;
  if (isMac) {
    const sym: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Mod: "⌘" };
    return ["Ctrl", "Alt", "Shift", "Mod"].filter((m) => parts.includes(m)).map((m) => sym[m]).join("") + label;
  }
  return [...parts.map((m) => (m === "Mod" ? "Ctrl" : m)), label].join("+");
}

/** First binding of a command, formatted for a tooltip, e.g. " (⌘S)". */
export function hint(map: KeyMap, id: string): string {
  const k = map[id]?.[0];
  return k ? ` (${formatBinding(k)})` : "";
}

/** Tauri accelerator for a binding, e.g. "Mod+Alt+ArrowUp" → "CmdOrCtrl+Alt+Up". */
export function toAccelerator(binding: string): string {
  const keys: Record<string, string> = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right" };
  return binding
    .split("+")
    .map((p) => (p === "Mod" ? "CmdOrCtrl" : p === "Ctrl" ? "Control" : keys[p] ?? p))
    .join("+");
}

/** The accelerators of every menu command, for the native menu. */
export function menuAccelerators(map: KeyMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of COMMANDS) if (c.menu && map[c.id]?.[0]) out[c.id] = toAccelerator(map[c.id][0]);
  return out;
}

/**
 * Why a binding cannot be used for a command, or null. Global commands need a modifier (or a
 * function key) so they never swallow ordinary typing.
 */
export function validate(map: KeyMap, id: string, binding: string): string | null {
  const cmd = COMMAND.get(id);
  if (!cmd) return "Unknown command";
  const parts = binding.split("+");
  const key = parts[parts.length - 1];
  const hasMod = parts.some((p) => p === "Mod" || p === "Ctrl" || p === "Alt");
  if (cmd.scope === "global" && !hasMod && !/^F\d{1,2}$/.test(key)) {
    return "Shortcuts that work everywhere need ⌘/Ctrl or Alt, so they never interfere with typing.";
  }
  const b = normalize(binding);
  const clash = COMMANDS.find(
    (c) =>
      c.id !== id &&
      (c.scope === cmd.scope || c.scope === "global" || cmd.scope === "global") &&
      map[c.id]?.some((k) => normalize(k) === b),
  );
  return clash ? `Already used by “${clash.label}”` : null;
}
