import { align, gaps } from './align';

/**
 * Finds the place of a suggested change in text: first in the text the model
 * got, later in the note as it is by then.
 */

export interface Placed {
  /** The text with the change in it. */
  text: string;
  /** `old` was there more than once, so this may be the wrong place. */
  unsure: boolean;
}

/** Text with `old` replaced, null when `old` is not in it. `nth` picks the
 *  place when the model means several that read the same. */
export function placeFix(text: string, old: string, fresh: string, nth = 0): Placed | null {
  const exact = replaceNth(text, old, fresh, nth);
  if (exact) return exact;
  // Models sometimes add a code fence, or change the spaces around lines.
  const [bareOld, bareFresh] = [unfence(old), unfence(fresh)];
  return replaceNth(text, bareOld, bareFresh, nth) ?? replaceLines(text, bareOld, bareFresh, nth);
}

function replaceNth(text: string, old: string, fresh: string, nth: number): Placed | null {
  if (!old) return null;
  const places: number[] = [];
  for (let at = text.indexOf(old); at >= 0; at = text.indexOf(old, at + old.length)) places.push(at);
  if (nth >= places.length) return null;
  const at = places[nth];
  let end = at + old.length;
  // Deleting whole lines takes one of their line breaks along.
  let start = at;
  if (!fresh && isLineStart(text, at) && isLineEnd(text, end)) {
    if (end < text.length) end++;
    else if (start > 0) start--;
  }
  return {
    text: text.slice(0, start) + fresh + text.slice(end),
    unsure: nth === 0 && places.length > 1,
  };
}

const isLineStart = (text: string, at: number) => at === 0 || text[at - 1] === '\n';
const isLineEnd = (text: string, at: number) => at === text.length || text[at] === '\n';

function replaceLines(text: string, old: string, fresh: string, nth: number): Placed | null {
  const lines = text.split('\n');
  const wanted = trimBlankEnds(old.split('\n'));
  if (!wanted.length) return null;
  const places = lines.flatMap((_, i) =>
    wanted.every((line, k) => lines[i + k]?.trim() === line.trim()) ? i : [],
  );
  if (nth >= places.length) return null;
  const at = places[nth];
  const indent = missingIndent(lines[at], wanted[0]);
  const added = fresh.trim()
    ? trimBlankEnds(fresh.split('\n')).map((line) => (line.trim() ? indent + line : line))
    : [];
  return {
    text: [...lines.slice(0, at), ...added, ...lines.slice(at + wanted.length)].join('\n'),
    unsure: nth === 0 && places.length > 1,
  };
}

function missingIndent(actual: string, given: string): string {
  const [a, b] = [actual, given].map((line) => /^\s*/.exec(line)![0]);
  return a.endsWith(b) ? a.slice(0, a.length - b.length) : '';
}

function trimBlankEnds(lines: string[]): string[] {
  let [start, end] = [0, lines.length];
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

function unfence(text: string): string {
  return /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(text)?.[1] ?? text;
}

/** `current` with the changes that lead from `base` to `changed`. Null when the
 *  lines they are about were edited in the meantime. */
export function rebase(base: string[], changed: string[], current: string[]): string[] | null {
  const moved = new Map(align(base, current));
  const out: string[] = [];
  let at = 0;
  for (const [startA, endA, startB, endB] of gaps(align(base, changed), base.length, changed.length)) {
    const [before, after] = [moved.get(startA - 1), moved.get(endA)];
    let start: number;
    if (endA > startA) {
      const first = moved.get(startA);
      if (first === undefined) return null;
      for (let i = startA; i < endA; i++) if (moved.get(i) !== first + i - startA) return null;
      start = first;
      // A line like "}" is in many places; it is the right one next to a line that stayed.
      const anchored =
        startA === 0 || endA === base.length || before === start - 1 || after === start + endA - startA;
      if (!anchored && count(current, current.slice(start, start + endA - startA)) > 1) return null;
    } else if (before !== undefined) {
      start = before + 1;
    } else if (after !== undefined) {
      start = after;
    } else {
      return null;
    }
    out.push(...current.slice(at, start), ...changed.slice(startB, endB));
    at = start + endA - startA;
  }
  return [...out, ...current.slice(at)];
}

function count(lines: string[], piece: string[]): number {
  return lines.filter((_, i) => piece.every((line, k) => lines[i + k] === line)).length;
}
