/** Longest-common-subsequence work above this many steps is not worth the wait. */
const MAX_STEPS = 4_000_000;

/** Index pairs of the entries two lists share, in order: what a diff keeps. */
export function align(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < head; i++) pairs.push([i, i]);
  pairs.push(...alignMiddle(a, b, head, a.length - tail, b.length - tail));
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i]);
  return pairs;
}

function alignMiddle(
  a: readonly string[],
  b: readonly string[],
  start: number,
  endA: number,
  endB: number,
): Array<[number, number]> {
  const n = endA - start;
  const m = endB - start;
  if (!n || !m || n * m > MAX_STEPS) return [];

  // best[i][j]: longest match of what is left from i and j on.
  const width = m + 1;
  const best = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i * width + j] =
        a[start + i] === b[start + j]
          ? best[(i + 1) * width + j + 1] + 1
          : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }

  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** The stretches between kept entries, as [startA, endA, startB, endB]. */
export function gaps(
  pairs: Array<[number, number]>,
  lengthA: number,
  lengthB: number,
): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  let [a, b] = [0, 0];
  for (const [i, j] of [...pairs, [lengthA, lengthB] as [number, number]]) {
    if (i > a || j > b) out.push([a, i, b, j]);
    [a, b] = [i + 1, j + 1];
  }
  return out;
}

/** Words, runs of spaces and single signs. */
export function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}
