// A worksheet text cell: an auto-growing textarea with Excel-like keys and autocomplete from
// texts already written elsewhere in the study.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useKeyMap } from "../bus";
import { formatBinding, match } from "../keymap";
import { suggest, type Entry, type Suggestion } from "../suggest";

export interface CellAddress {
  cellId: string;
  r: number;
  c: number;
  /** Number of worksheet lines the cell covers (merged group cells). */
  span?: number;
}

interface Props extends CellAddress {
  value: string;
  onChange: (v: string) => void;
  rowId: string;
  /** Texts to suggest; none disables autocomplete. */
  entries?: Entry[];
  placeholder?: string;
  /** Item the cell shows (not suggested to itself). */
  itemId?: string;
  /** Picking a suggestion of a coded item links to it instead of copying its text. */
  onPick?: (entry: Entry) => void;
  /** Handles a key first; return true to stop the default handling. */
  onKey?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onBlur?: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
  className?: string;
}

export function GridText(props: Props) {
  const km = useKeyMap();
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const original = useRef(props.value);
  const [focused, setFocused] = useState(false);
  // Suggestions show only after typing in this visit to the cell, and until dismissed.
  const [typed, setTyped] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  // The cell grows with its text, which wraps at the column's width (also when the column is resized).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = "0";
      el.style.height = `${el.scrollHeight}px`;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const list: Suggestion[] = useMemo(
    () => (focused && typed && props.entries && !props.value.includes("\n") ? suggest(props.entries, props.value, props.rowId, props.itemId) : []),
    [focused, typed, props.entries, props.value, props.rowId, props.itemId],
  );
  const open = list.length > 0;
  const ghost = open && highlight <= 0 && list[0].prefix && !/^\s/.test(props.value) ? list[0].entry.text.slice(props.value.length) : "";

  const accept = (s: Suggestion) => {
    if (s.entry.itemId && props.onPick) props.onPick(s.entry);
    else props.onChange(s.entry.text);
    setTyped(false);
    setHighlight(-1);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (el) el.selectionStart = el.selectionEnd = el.value.length;
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (props.onKey?.(e)) return;
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (open) {
      if (e.key === "ArrowDown" && plain && !e.shiftKey) return stop(), setHighlight((h) => Math.min(h + 1, list.length - 1));
      if (e.key === "ArrowUp" && plain && !e.shiftKey && highlight >= 0) return stop(), setHighlight((h) => h - 1);
      if (e.key === "Tab" && plain && !e.shiftKey && (highlight >= 0 || ghost)) return stop(), accept(list[Math.max(highlight, 0)]);
      if (e.key === "Enter" && plain && !e.shiftKey && highlight >= 0) return stop(), accept(list[highlight]);
      if (e.key === "ArrowRight" && plain && ghost && e.currentTarget.selectionStart === props.value.length) return stop(), accept(list[0]);
      if (e.key === "Escape") return stop(), setTyped(false);
    }
    const cmd = match(km, e, "worksheet");
    if (cmd === "ws-cancel" && props.value !== original.current) {
      stop();
      props.onChange(original.current);
      setTyped(false);
      return;
    }
    if (cmd === "ws-newline" || cmd === "ws-linebreak") {
      stop();
      const el = e.currentTarget;
      const { selectionStart: a, selectionEnd: b, value } = el;
      props.onChange(value.slice(0, a) + "\n" + value.slice(b));
      requestAnimationFrame(() => {
        if (ref.current) ref.current.selectionStart = ref.current.selectionEnd = a + 1;
      });
    }
  };

  // Keep the list attached to the cell while the worksheet scrolls.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const move = () => setTick((t) => t + 1);
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, [open]);

  const rect = open ? wrap.current?.getBoundingClientRect() : undefined;

  return (
    <div ref={wrap} className={`grid-text ${focused ? "focused" : ""}`}>
      {ghost && (
        <div className="cell-ghost" aria-hidden="true">
          <span className="ghost-typed">{props.value}</span>
          <span className="ghost-rest">{ghost}</span>
        </div>
      )}
      <textarea
        ref={ref}
        className={`cell-input ${props.className ?? ""}`}
        rows={1}
        value={props.value}
        placeholder={focused ? props.placeholder : undefined}
        data-cellid={props.cellId}
        data-r={props.r}
        data-c={props.c}
        data-span={props.span ?? 1}
        spellCheck
        onChange={(e) => {
          props.onChange(e.target.value);
          setTyped(true);
          setHighlight(-1);
        }}
        onFocus={() => {
          original.current = props.value;
          setFocused(true);
          setTyped(false);
        }}
        onBlur={(e) => {
          setFocused(false);
          props.onBlur?.(e);
        }}
        onKeyDown={onKeyDown}
      />
      {open &&
        rect &&
        createPortal(
          <SuggestList
            list={list}
            highlight={Math.max(highlight, ghost ? 0 : -1)}
            rect={rect}
            onPick={accept}
            onHover={setHighlight}
          />,
          document.body,
        )}
    </div>
  );
}

function SuggestList(props: {
  list: Suggestion[];
  highlight: number;
  rect: DOMRect;
  onPick: (s: Suggestion) => void;
  onHover: (i: number) => void;
}) {
  const { rect } = props;
  // Below the cell, or above it when there is no room underneath.
  const below = window.innerHeight - rect.bottom > 220;
  const style: React.CSSProperties = {
    left: Math.min(rect.left, window.innerWidth - 380),
    width: Math.max(rect.width, 320),
    ...(below ? { top: rect.bottom + 2 } : { bottom: window.innerHeight - rect.top + 2 }),
  };
  return (
    <div className="suggest" style={style} onMouseDown={(e) => e.preventDefault()}>
      <div className="suggest-head">
        {props.list.some((s) => s.entry.itemId) ? "Already in this study — picking one links to it (same code)" : "Used elsewhere in this study"}
      </div>
      {props.list.map((s, i) => {
        const t = s.entry.text;
        const refs = [...new Set(s.entry.sources.map((x) => x.ref).filter(Boolean))];
        return (
          <div
            key={s.entry.itemId ?? s.entry.key}
            className={`suggest-item ${i === props.highlight ? "active" : ""}`}
            onMouseEnter={() => props.onHover(i)}
            onClick={() => props.onPick(s)}
          >
            {s.entry.code && <span className="code-chip">{s.entry.code}</span>}
            <span className="suggest-text">
              {t.slice(0, s.at[0])}
              <mark>{t.slice(s.at[0], s.at[1])}</mark>
              {t.slice(s.at[1])}
            </span>
            <span className="suggest-refs" title={refs.join(", ")}>
              {refs.length === 0 ? "not used yet" : `${refs.length === 1 ? "line" : "lines"} ${refs.slice(0, 3).join(", ")}${refs.length > 3 ? ` +${refs.length - 3}` : ""}`}
            </span>
          </div>
        );
      })}
      <div className="suggest-foot">
        <span><kbd>{formatBinding("Tab")}</kbd> {props.list.some((s) => s.entry.itemId) ? "link" : "accept"}</span>
        <span><kbd>↑</kbd><kbd>↓</kbd> choose</span>
        <span><kbd>Esc</kbd> dismiss</span>
      </div>
    </div>
  );
}
