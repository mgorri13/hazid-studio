// Copy and paste between worksheet cells, worksheets, and other programs (Excel).
//
// The system clipboard always gets tab-separated text, as spreadsheets use. The app also keeps
// what it copied with the links to coded items, so pasting inside the app links the same codes;
// when the clipboard text is no longer what the app put there, the text is used instead.
import type { Row } from "./types";

export type CellValue = { text: string; itemId?: string };

export type Clip =
  /** Whole lines (pasted as new lines, every field kept). */
  | { kind: "rows"; rows: Row[]; text: string }
  /** A block of cells, by visible column. */
  | { kind: "cells"; cells: CellValue[][]; text: string };

let last: Clip | null = null;

export function remember(clip: Clip) {
  last = clip;
}

/** The app's own copy for this clipboard text, if it is still the same. */
export function recall(text: string): Clip | null {
  return last && normalizeEol(last.text) === normalizeEol(text) ? last : null;
}

const normalizeEol = (s: string) => s.replace(/\r\n?/g, "\n").replace(/\n$/, "");

/** One cell for tab-separated text: quoted when it holds tabs, line breaks or quotes (as Excel does). */
const quote = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export const toTsv = (grid: string[][]) => grid.map((row) => row.map(quote).join("\t")).join("\n");

/** Parses tab-separated text, with Excel's quoting of cells that contain line breaks. */
export function parseTsv(text: string): string[][] {
  const s = normalizeEol(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let quoted = false;
  while (i < s.length) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (ch === '"') {
        quoted = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
      i++;
    } else if (ch === "\t") {
      row.push(cell);
      cell = "";
      i++;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else {
      cell += ch;
      i++;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

/** True for clipboard text that is a block of cells rather than text for one cell. */
export const isGrid = (text: string) => text.includes("\t");
