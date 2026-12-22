export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Side lengths and distance to others, all in board units. */
export interface SquareSize {
  wanted: number;
  smallest: number;
  gap: number;
}

/** A square with (x, y) in the middle, small enough to keep clear of `items` and
 *  of the edges of `sections`, inside or outside of them. null when that would
 *  make it smaller than allowed. */
export function squareAround(
  x: number,
  y: number,
  size: SquareSize,
  items: Box[],
  sections: Box[],
): Box | null {
  let half = size.wanted / 2;
  const keepClear = (distance: number) => (half = Math.min(half, distance - size.gap));
  for (const box of items) keepClear(Math.max(0, outside(x, y, box)));
  for (const box of sections) keepClear(Math.abs(outside(x, y, box)));
  return half < size.smallest / 2 ? null : square(x, y, half * 2);
}

export function square(x: number, y: number, side: number): Box {
  return { x: x - side / 2, y: y - side / 2, width: side, height: side };
}

/** How far a square around the point can grow before it touches the box.
 *  Negative inside of it: how far to its nearest edge. */
function outside(x: number, y: number, box: Box): number {
  return Math.max(box.x - x, x - (box.x + box.width), box.y - y, y - (box.y + box.height));
}
