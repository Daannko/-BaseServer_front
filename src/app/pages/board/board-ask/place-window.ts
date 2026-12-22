/** Everything here is in screen pixels. */
export interface Span {
  left: number;
  right: number;
}

export interface Placed {
  x: number;
  width: number;
}

/** Gap between the window and what it is about, and to the edges of the screen. */
export const EDGE = 12;
const WIDTH = 580;
/** Narrower than this, a comparison of old and new lines is hard to read. */
const NARROW = 340;

/** Puts a window to the right of a note. Where there is no room it goes to the
 *  right of the text selected in it, then to the left of the note, then to the
 *  right edge of the screen. `free` is the part of the screen to stay in. */
export function placeBeside(note: Span | null, text: Span | null, free: Span): Placed {
  const [min, max] = [free.left + EDGE, free.right - EDGE];
  for (const span of [note, text]) {
    if (!span) continue;
    const x = Math.max(min, span.right + EDGE);
    if (max - x >= NARROW) return { x, width: Math.min(WIDTH, max - x) };
  }
  if (note && note.left - EDGE <= max) {
    const width = Math.min(WIDTH, note.left - EDGE - min);
    if (width >= NARROW) return { x: note.left - EDGE - width, width };
  }
  const width = Math.min(WIDTH, max - min);
  return { x: max - width, width };
}

/** Moves a window sideways when it would lie right over others, so that a strip
 *  of each stays visible. `others` has their left edges. */
export function keepOthersVisible(x: number, width: number, others: number[], free: Span): number {
  const STRIP = 48;
  for (let i = 0; i <= others.length; i++) {
    for (const next of [x + i * STRIP, x - i * STRIP]) {
      const isOnScreen = next >= free.left + EDGE && next + width <= free.right - EDGE;
      if (isOnScreen && others.every((o) => Math.abs(o - next) >= STRIP)) return next;
    }
  }
  return x;
}
