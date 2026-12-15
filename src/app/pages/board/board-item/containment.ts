import type { BoardItem } from './board-item.data';

type Box = Pick<BoardItem, 'x' | 'y' | 'width' | 'height'>;

/** True when `inner` is fully inside `outer`. */
export function contains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** How much of `item` lies on `other`, 0..1. */
export function coveredBy(item: Box, other: Box): number {
  const w = Math.min(item.x + item.width, other.x + other.width) - Math.max(item.x, other.x);
  const h = Math.min(item.y + item.height, other.y + other.height) - Math.max(item.y, other.y);
  return w > 0 && h > 0 ? (w * h) / (item.width * item.height || 1) : 0;
}

/** The section an item belongs to: the smallest one its middle is in. A
 *  section belongs to another one only when it is fully inside. */
export function sectionOf<S extends Box>(item: Box, sections: readonly S[], isSection = false): S | null {
  const x = item.x + item.width / 2;
  const y = item.y + item.height / 2;
  let found: S | null = null;
  for (const s of sections) {
    if ((s as Box) === item) continue;
    const inside = isSection
      ? contains(s, item) && s.width * s.height > item.width * item.height
      : x >= s.x && x <= s.x + s.width && y >= s.y && y <= s.y + s.height;
    if (inside && (!found || s.width * s.height < found.width * found.height)) found = s;
  }
  return found;
}
