// Lists every keyboard shortcut and lets the user change them.
import { useEffect, useState } from "react";
import { COMMANDS, eventToBinding, formatBinding, normalize, resetKeyMap, validate, type KeyMap } from "../keymap";

interface Props {
  keymap: KeyMap;
  onChange: (map: KeyMap) => void;
  onClose: () => void;
  /** Recording a key: the native menu must not take the keys first. */
  onRecording: (on: boolean) => void;
}

export function ShortcutsDialog({ keymap, onChange, onClose, onRecording }: Props) {
  const [query, setQuery] = useState("");
  // Binding being recorded: command id and index (index = length adds a binding).
  const [recording, setRecording] = useState<{ id: string; index: number } | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    onRecording(!!recording);
    return () => onRecording(false);
  }, [recording, onRecording]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!recording) {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setRecording(null);
        return;
      }
      const b = eventToBinding(e);
      if (!b) return;
      const binding = normalize(b);
      const problem = validate(keymap, recording.id, binding);
      if (problem) {
        setError({ id: recording.id, text: `${formatBinding(binding)}: ${problem}` });
        return;
      }
      const keys = [...(keymap[recording.id] ?? [])];
      keys[recording.index] = binding;
      onChange({ ...keymap, [recording.id]: keys });
      setRecording(null);
      setError(null);
    };
    // Capture, so the app's own shortcuts don't run while a key is being recorded.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, keymap, onChange, onClose]);

  const q = query.trim().toLowerCase();
  const shown = COMMANDS.filter(
    (c) => !q || c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q) || (keymap[c.id] ?? []).some((k) => formatBinding(k).toLowerCase().includes(q)),
  );
  const groups = [...new Set(shown.map((c) => c.group))];
  const isDefault = (id: string) => JSON.stringify(keymap[id]) === JSON.stringify(COMMANDS.find((c) => c.id === id)?.keys);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal shortcuts" role="dialog" aria-label="Keyboard shortcuts">
        <div className="modal-head">
          <h2>Keyboard shortcuts</h2>
          <input autoFocus className="search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn" onClick={() => onChange(resetKeyMap())}>Reset all</button>
          <button className="icon-btn" title="Close (Esc)" onClick={onClose}>×</button>
        </div>
        <p className="muted modal-note">Click a shortcut to change it, then press the new keys. Esc cancels.</p>
        <div className="modal-body">
          {groups.map((g) => (
            <section key={g} className="sc-group">
              <h3>{g}</h3>
              {shown
                .filter((c) => c.group === g)
                .map((c) => {
                  const keys = keymap[c.id] ?? [];
                  return (
                    <div key={c.id} className="sc-row">
                      <span className="sc-label">{c.label}</span>
                      <span className="sc-keys">
                        {keys.map((k, i) => (
                          <span key={i} className="sc-key-wrap">
                            <button
                              className={`kbd-btn ${recording?.id === c.id && recording.index === i ? "recording" : ""}`}
                              onClick={() => setRecording({ id: c.id, index: i })}
                              title="Click and press new keys"
                            >
                              {recording?.id === c.id && recording.index === i ? "Press keys…" : formatBinding(k)}
                            </button>
                            <button
                              className="icon-btn sc-remove"
                              title="Remove this shortcut"
                              onClick={() => onChange({ ...keymap, [c.id]: keys.filter((_, j) => j !== i) })}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        {recording?.id === c.id && recording.index === keys.length ? (
                          <button className="kbd-btn recording">Press keys…</button>
                        ) : (
                          <button className="icon-btn" title="Add a shortcut" onClick={() => setRecording({ id: c.id, index: keys.length })}>+</button>
                        )}
                        {!isDefault(c.id) && (
                          <button className="link-btn inline sc-reset" onClick={() => onChange({ ...keymap, [c.id]: [...c.keys] })}>
                            Reset
                          </button>
                        )}
                      </span>
                      {error?.id === c.id && <span className="sc-error">{error.text}</span>}
                    </div>
                  );
                })}
            </section>
          ))}
          <section className="sc-group">
            <h3>Worksheet selection and clipboard</h3>
            <div className="sc-row"><span className="sc-label">Select cells</span><span className="sc-keys">drag over cells · Shift+click · <kbd>{formatBinding("Shift+ArrowDown")}</kbd></span></div>
            <div className="sc-row"><span className="sc-label">Select whole lines</span><span className="sc-keys">click Ref · Shift+click Ref</span></div>
            <div className="sc-row"><span className="sc-label">Copy, cut, paste (cells, lines, to and from Excel)</span><span className="sc-keys"><kbd>{formatBinding("Mod+C")}</kbd> <kbd>{formatBinding("Mod+X")}</kbd> <kbd>{formatBinding("Mod+V")}</kbd></span></div>
            <div className="sc-row"><span className="sc-label">Clear selected cells / delete selected lines</span><span className="sc-keys"><kbd>{formatBinding("Backspace")}</kbd></span></div>
          </section>
          <section className="sc-group">
            <h3>P&ID viewer</h3>
            <div className="sc-row"><span className="sc-label">Navigate / Mark up tool</span><span className="sc-keys"><kbd>V</kbd> <kbd>M</kbd></span></div>
            <div className="sc-row"><span className="sc-label">Zoom</span><span className="sc-keys"><kbd>+</kbd> <kbd>−</kbd> · {formatBinding("Mod+")}scroll</span></div>
            <div className="sc-row"><span className="sc-label">Delete selected box</span><span className="sc-keys"><kbd>{formatBinding("Backspace")}</kbd></span></div>
          </section>
        </div>
      </div>
    </div>
  );
}
