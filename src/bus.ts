// Commands reach the app two ways: a key press seen by the webview, and a native menu item
// (clicked, or its accelerator). On some platforms one key press produces both, so a command
// that just ran from one source is ignored when the other reports it right after.
import { createContext, useContext, useEffect, useRef } from "react";
import type { KeyMap } from "./keymap";

type Source = "key" | "menu";
type Handler = (id: string) => boolean | void;

const handlers: Handler[] = [];
const last = new Map<string, { source: Source; time: number }>();
const WINDOW_MS = 350;

/** Runs a command; returns true if a handler took it. */
export function dispatch(id: string, source: Source): boolean {
  const now = performance.now();
  const prev = last.get(id);
  if (prev && prev.source !== source && now - prev.time < WINDOW_MS) return true;
  last.set(id, { source, time: now });
  // Newest handlers first: a mounted worksheet gets worksheet commands before the app does.
  for (let i = handlers.length - 1; i >= 0; i--) if (handlers[i](id)) return true;
  return false;
}

/** Registers a command handler for the lifetime of the component; return true when handled. */
export function useCommands(handler: Handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const h: Handler = (id) => ref.current(id);
    handlers.push(h);
    return () => {
      handlers.splice(handlers.indexOf(h), 1);
    };
  }, []);
}

export const KeyMapContext = createContext<KeyMap>({});
export const useKeyMap = () => useContext(KeyMapContext);
