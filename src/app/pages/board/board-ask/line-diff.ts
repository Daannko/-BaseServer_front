import { align, gaps, words } from './align';

export interface DiffPart {
  text: string;
  /** Differs from the line it is compared with. */
  changed: boolean;
}

export interface DiffRow {
  kind: 'same' | 'removed' | 'added' | 'skipped';
  parts: DiffPart[];
  /** Number of unchanged lines left out, for `skipped`. */
  count?: number;
}

/** Unchanged lines shown around a change. */
const CONTEXT = 3;
/** Below this share of common text, two lines are not versions of each other. */
const SIMILAR = 0.4;

/** Line by line changes, like git: removed lines, then the added ones. */
export function lineDiff(before: string[], after: string[]): DiffRow[] {
  const rows: DiffRow[] = [];
  const pairs = align(before, after);
  const changes = gaps(pairs, before.length, after.length);
  let at = 0;
  const same = (end: number) => {
    for (; at < end; at++) rows.push(row('same', before[at]));
  };
  for (const [startA, endA, startB, endB] of changes) {
    same(startA);
    rows.push(...change(before.slice(startA, endA), after.slice(startB, endB)));
    at = endA;
  }
  same(before.length);
  return fold(rows);
}

function row(kind: DiffRow['kind'], text: string): DiffRow {
  return { kind, parts: [{ text, changed: false }] };
}

/** One changed stretch. Lines at the same place in it are compared by word. */
function change(removed: string[], added: string[]): DiffRow[] {
  const old = removed.map((text) => row('removed', text));
  const fresh = added.map((text) => row('added', text));
  for (let i = 0; i < Math.min(old.length, fresh.length); i++) {
    const parts = wordDiff(removed[i], added[i]);
    if (parts) [old[i].parts, fresh[i].parts] = parts;
  }
  return [...old, ...fresh];
}

function wordDiff(before: string, after: string): [DiffPart[], DiffPart[]] | null {
  const [a, b] = [words(before), words(after)];
  const pairs = align(a, b);
  const kept = pairs.reduce((n, [i]) => n + a[i].trim().length, 0);
  const size = (list: string[]) => list.reduce((n, w) => n + w.trim().length, 0);
  if (kept < SIMILAR * Math.max(size(a), size(b), 1)) return null;
  return [
    mark(a, new Set(pairs.map(([i]) => i))),
    mark(b, new Set(pairs.map(([, j]) => j))),
  ];
}

function mark(list: string[], kept: Set<number>): DiffPart[] {
  const parts: DiffPart[] = [];
  list.forEach((text, i) => {
    const changed = !kept.has(i);
    const last = parts[parts.length - 1];
    if (last?.changed === changed) last.text += text;
    else parts.push({ text, changed });
  });
  return parts;
}

/** Leaves out long unchanged stretches. */
function fold(rows: DiffRow[]): DiffRow[] {
  const near = rows.map((_, i) =>
    rows
      .slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1)
      .some((r) => r.kind !== 'same'),
  );
  const out: DiffRow[] = [];
  for (let i = 0; i < rows.length; ) {
    let end = i;
    while (end < rows.length && !near[end]) end++;
    // Hiding a line or two behind a "2 lines" row would save nothing.
    if (end - i > 2) out.push({ kind: 'skipped', parts: [], count: end - i });
    else out.push(...rows.slice(i, end));
    if (end < rows.length) out.push(rows[end]);
    i = end + 1;
  }
  return out;
}
