/**
 * Tidy up: puts the contents of a section on an even grid of columns. Every
 * item takes the free place closest to where it was, so what stood on the left
 * stays on the left. Pure geometry: no board items, no DOM.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `rows`: items line up in rows, as many as the section needs.
 *  `columns`: even columns. `mosaic`: columns, long notes twice as wide.
 *  `spaced`: nothing changes size or direction, only the gaps become equal. */
export type TidyStyle = 'rows' | 'columns' | 'mosaic' | 'spaced';

export interface TidyItem {
  id: string;
  /** Where it is now. */
  old: Rect;
  /** Numbers of columns it may take. */
  spans: number[];
  /** Size it gets in a place this wide. */
  fit: (width: number) => { width: number; height: number };
  /** May be made taller to line up with its neighbours. */
  stretch: boolean;
}

/** A section inside the section being tidied. */
export interface TidyNested {
  section: TidySection;
  /** Room above its frame for its name. */
  nameHeight: number;
}

export interface TidySection {
  id: string;
  old: Rect;
  items: TidyItem[];
  nested: TidyNested[];
  /** Nested only: false leaves its inside alone and moves it as a whole. */
  arrange: boolean;
}

export interface TidyOptions {
  style: TidyStyle;
  columnWidth: number;
  /** Numbers of rows picked by hand, by section id. */
  rows: ReadonlyMap<string, number>;
  /** Space between neighbours in the `spaced` style. */
  gap?: number;
}

export interface TidyResult {
  width: number;
  height: number;
  /** Rows of each section laid out, by section id ('rows' style only). */
  rows: Map<string, number>;
  /** Places of everything inside when the section's corner is at (x, y). */
  place: (x: number, y: number) => Map<string, Rect>;
}

const GAP = 28;
export const PADDING = 32;
/** Space between two rows, wider than between notes so rows read as rows. */
const ROW_GAP = GAP + 44;
const MAX_COLUMNS = 7;

/** An item or nested section while it is being placed. Positions are fractions
 *  of the section's old extent: where it was, whatever the new size. */
interface Cell {
  left: number;
  right: number;
  top: number;
  bottom: number;
  midX: number;
  midY: number;
  spans: number[];
  height: (span: number) => number;
  stretch: boolean;
}

interface Slot {
  column: number;
  span: number;
}

interface Grid {
  columns: number;
  slots: Slot[];
  y: number[];
  /** Added to each cell's height to line up the bottoms. */
  extra: number[];
  height: number;
  cost: number;
  rows: number;
}

/** Work allowed for one tidy, so a section with a hundred notes stays quick. */
interface Budget {
  left: number;
}

const spanWidth = (span: number, column: number) => span * (column + GAP) - GAP;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
const square = (n: number) => n * n;

/** Place the cells in a fixed number of columns, moving each as little as
 *  possible: hill climbing from a few starts. `ratio` is width / height. */
function packGrid(cells: Cell[], columns: number, ratio: number, budget: Budget): Grid {
  const n = cells.length;
  const order = cells
    .map((_, i) => i)
    .sort((a, b) => cells[a].midY - cells[b].midY || cells[a].midX - cells[b].midX);

  /** Let every cell fall onto the ones above it. */
  const drop = (slots: Slot[]) => {
    const heights: number[] = Array(columns).fill(0);
    const y: number[] = Array(n);
    let holes = 0;
    for (const i of order) {
      const { column, span } = slots[i];
      let top = 0;
      for (let c = column; c < column + span; c++) top = Math.max(top, heights[c]);
      for (let c = column; c < column + span; c++) {
        holes += top - heights[c];
        heights[c] = top + cells[i].height(span) + GAP;
      }
      y[i] = top;
    }
    return { y, heights, holes };
  };

  const cost = (slots: Slot[]): number => {
    budget.left -= n * n;
    const { y, heights, holes } = drop(slots);
    const bottom = Math.max(...heights);
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const { column, span } = slots[i];
      const x = (column + span / 2) / columns;
      const mid = (y[i] + cells[i].height(span) / 2) / bottom;
      moved += square((x - cells[i].midX) * ratio) + square(mid - cells[i].midY);
      for (let j = 0; j < n; j++) {
        // Two that stood side by side, or above each other, swapped places.
        if (cells[i].right <= cells[j].left + 0.01 && column > slots[j].column) moved += 0.25;
        if (
          cells[i].bottom <= cells[j].top + 0.01 &&
          column === slots[j].column &&
          y[i] > y[j]
        ) {
          moved += 0.25;
        }
      }
    }
    const ragged = sum(heights.map((h) => square(bottom - h))) / columns / square(bottom);
    const unused = heights.filter((h) => !h).length / columns;
    return moved / n + ragged * 1.6 + (holes / (bottom * columns)) * 2.5 + unused;
  };

  const start = (attempt: number): Slot[] =>
    cells.map((cell, k) => {
      const wanted = attempt % 2 ? cell.spans[cell.spans.length - 1] : cell.spans[0];
      const span = wanted > columns ? cell.spans[0] : wanted;
      const nudge = attempt > 1 ? (((k * 7 + attempt * 3) % 5) - 2) * 0.3 : 0;
      const column = Math.round(cell.midX * columns - span / 2 + nudge);
      return { span, column: Math.max(0, Math.min(columns - span, column)) };
    });

  let best = start(0);
  let bestCost = cost(best);
  for (let attempt = 0; attempt < 6 && budget.left > 0; attempt++) {
    let slots = start(attempt);
    let slotsCost = cost(slots);
    for (let round = 0; round < 40 && budget.left > 0; round++) {
      let next: Slot[] | null = null;
      let nextCost = slotsCost - 1e-7;
      const consider = (candidate: Slot[]) => {
        if (budget.left <= 0) return;
        const c = cost(candidate);
        if (c < nextCost) {
          nextCost = c;
          next = candidate;
        }
      };
      for (let i = 0; i < n; i++) {
        for (const span of cells[i].spans) {
          for (let column = 0; column <= columns - span; column++) {
            if (column === slots[i].column && span === slots[i].span) continue;
            consider(slots.map((s, k) => (k === i ? { column, span } : s)));
          }
        }
        for (let j = i + 1; j < n; j++) {
          if (slots[i].column === slots[j].column || slots[i].span !== slots[j].span) continue;
          consider(slots.map((s, k) => (k === i ? slots[j] : k === j ? slots[i] : s)));
        }
      }
      if (!next) break;
      slots = next;
      slotsCost = nextCost;
    }
    if (slotsCost < bestCost) {
      best = slots;
      bestCost = slotsCost;
    }
  }

  const { y, heights } = drop(best);
  return {
    columns,
    slots: best,
    y,
    extra: cells.map(() => 0),
    height: Math.max(...heights) - GAP,
    cost: bestCost,
    rows: 1,
  };
}

/** Line up the bottoms: share what is left at the end of a column between its
 *  notes, unless that is more than `limit` of the height. */
function alignBottoms(grid: Grid, cells: Cell[], limit: number): Grid {
  for (let column = 0; column < grid.columns; column++) {
    const inColumn = cells
      .map((_, i) => i)
      .filter((i) => {
        const s = grid.slots[i];
        return s.column <= column && s.column + s.span > column;
      })
      .sort((a, b) => grid.y[a] - grid.y[b]);
    if (!inColumn.length) continue;
    const last = inColumn[inColumn.length - 1];
    const used = grid.y[last] + cells[last].height(grid.slots[last].span) + grid.extra[last];
    const free = grid.height - used;
    if (free <= 0 || free > grid.height * limit) continue;

    // Only those under the last wide one: above it, another column would break.
    const lastWide = inColumn.map((i) => grid.slots[i].span > 1).lastIndexOf(true);
    const tail = inColumn.slice(lastWide + 1);
    // A picture keeps its size, so what is under it moves but it does not grow.
    const growing = tail.filter((i) => cells[i].stretch);
    const total = sum(growing.map((i) => cells[i].height(1)));
    let added = 0;
    for (const i of growing.length ? tail : []) {
      grid.y[i] += added;
      if (!cells[i].stretch) continue;
      grid.extra[i] = (free * cells[i].height(1)) / total;
      added += grid.extra[i];
    }
  }
  return grid;
}

/**
 * Split the cells, ordered from the top, into `rows` groups. A row starts where
 * the notes above have ended, so a cut through a note costs; so do notes of one
 * row that started at different heights, and columns left empty.
 */
function splitRows(
  order: number[],
  cells: Cell[],
  columns: number,
  rows: number,
  byHand: boolean,
): { rows: number[][]; cost: number } {
  const n = order.length;
  const top = order.map((i) => cells[i].top);
  const span = order.map((i) => cells[i].spans[0]);
  const mean = sum(top) / n;
  const spread = Math.max(0.02, sum(top.map((t) => square(t - mean))) / n);
  const weight = byHand ? 0.25 : 1;

  /** How much of the row above reaches below a cut before this cell. */
  const cutsThrough = order.map((_, a) => {
    let cut = 0;
    for (let k = 0; k < a; k++) {
      const { top: t, bottom } = cells[order[k]];
      const below = (bottom - top[a]) / (bottom - t || 1);
      if (below > 0.12) cut += Math.min(1, below * 1.5) * span[k];
    }
    return Math.min(1, cut / columns);
  });

  const rowCost = (a: number, b: number): number => {
    const tops = top.slice(a, b);
    const rowMean = sum(tops) / (b - a);
    const uneven = sum(tops.map((t) => square(t - rowMean)));
    const empty = Math.max(0, columns - sum(span.slice(a, b))) / columns;
    return (
      (weight * 0.8 * uneven) / n / spread +
      (byHand ? 3 * empty * empty : 0.6 * empty) / rows +
      (a ? weight * 1.5 * cutsThrough[a] : 0)
    );
  };

  let costs: number[] = [0, ...Array(n).fill(Infinity)];
  const starts: number[][] = [];
  for (let row = 1; row <= rows; row++) {
    const next: number[] = Array(n + 1).fill(Infinity);
    const from: number[] = [];
    for (let b = row; b <= n; b++) {
      for (let a = row - 1; a < b; a++) {
        const c = costs[a] + rowCost(a, b);
        if (c < next[b]) {
          next[b] = c;
          from[b] = a;
        }
      }
    }
    costs = next;
    starts.push(from);
  }

  const result: number[][] = [];
  let end = n;
  for (let row = rows - 1; row >= 0; row--) {
    const begin = starts[row][end];
    result.unshift(order.slice(begin, end));
    end = begin;
  }
  return { rows: result, cost: costs[n] };
}

/** Lay the cells out in rows: every number of rows is tried, or only `wanted`. */
function packRows(
  cells: Cell[],
  columns: number,
  ratio: number,
  wanted: number | undefined,
  budget: Budget,
): Grid {
  const n = cells.length;
  const order = cells
    .map((_, i) => i)
    .sort((a, b) => cells[a].top - cells[b].top || cells[a].midX - cells[b].midX);
  const most = Math.max(1, Math.min(n, Math.ceil(sum(cells.map((c) => c.spans[0])) / columns)));
  const first = wanted ? Math.min(wanted, n) : Math.ceil(n / 24);
  const last = wanted ? first : Math.max(first, most);

  let best: Grid | null = null;
  for (let count = first; count <= last; count++) {
    const split = splitRows(order, cells, columns, count, !!wanted);
    const grid: Grid = {
      columns,
      slots: [],
      y: [],
      extra: [],
      height: 0,
      cost: 0,
      rows: count,
    };
    let top = 0;
    let filled = 0;
    for (const row of split.rows) {
      const rowTop = Math.min(...row.map((i) => cells[i].top));
      const rowBottom = Math.max(...row.map((i) => cells[i].bottom));
      const within = (v: number) => (v - rowTop) / (rowBottom - rowTop || 1);
      const local = row.map((i) => ({
        ...cells[i],
        top: within(cells[i].top),
        bottom: within(cells[i].bottom),
        midY: within(cells[i].midY),
      }));
      const packed = alignBottoms(packGrid(local, columns, ratio * count, budget), local, 0.5);
      row.forEach((i, k) => {
        grid.slots[i] = packed.slots[k];
        grid.y[i] = top + packed.y[k];
        grid.extra[i] = packed.extra[k];
        const { span } = packed.slots[k];
        filled += (cells[i].height(span) + packed.extra[k] + GAP) * span;
      });
      top += packed.height + ROW_GAP;
    }
    grid.height = top - ROW_GAP;

    const area = columns * (grid.height + GAP - (count - 1) * (ROW_GAP - GAP));
    const moved = cells.map((cell, i) => {
      const { column, span } = grid.slots[i];
      const x = (column + span / 2) / columns;
      const mid = (grid.y[i] + cell.height(span) / 2) / grid.height;
      return square((x - cell.midX) * Math.min(ratio, 2)) + square(mid - cell.midY);
    });
    grid.cost = sum(moved) / n + (1 - filled / area) * 0.25 + split.cost + 0.002 * count;
    if (!best || grid.cost < best.cost) best = grid;
  }
  return best!;
}

/** Lay out one section. Null when there is nothing in it. */
export function layoutSection(
  section: TidySection,
  options: TidyOptions,
  budget: Budget = { left: 4e8 },
): TidyResult | null {
  return layout(section, options, budget, false);
}

function layout(
  section: TidySection,
  options: TidyOptions,
  budget: Budget,
  nested: boolean,
): (TidyResult & { span: number }) | null {
  const { style, columnWidth } = options;
  const rows = new Map<string, number>();

  const inner = section.nested.map(({ section: child, nameHeight }) => {
    const result = child.arrange ? layout(child, options, budget, true) : null;
    result?.rows.forEach((count, id) => rows.set(id, count));
    const height = nameHeight + (result?.height ?? child.old.height);
    const span = result?.span ?? Math.ceil((child.old.width + GAP) / (columnWidth + GAP));
    return { child, nameHeight, result, height, span };
  });
  const count = section.items.length;
  if (!count && !inner.length) return null;
  if (style === 'spaced') return spacedLayout(section, inner, options, rows);

  // Old positions as fractions of what the contents covered.
  const olds = [
    ...section.items.map((i) => i.old),
    ...inner.map(({ child, nameHeight }) => ({
      ...child.old,
      y: child.old.y - nameHeight,
      height: child.old.height + nameHeight,
    })),
  ];
  const left = Math.min(...olds.map((r) => r.x));
  const top = Math.min(...olds.map((r) => r.y));
  const width = Math.max(...olds.map((r) => r.x + r.width)) - left || 1;
  const height = Math.max(...olds.map((r) => r.y + r.height)) - top || 1;

  /** A nested section keeps to the columns around it, so its own are narrower. */
  const columnFor = (columns: number) =>
    nested
      ? (spanWidth(columns, columnWidth) - 2 * PADDING - (columns - 1) * GAP) / columns
      : columnWidth;

  const cellsFor = (column: number): Cell[] =>
    olds.map((r, i) => {
      const item = section.items[i];
      const block = inner[i - count];
      const heights = new Map<number, number>();
      const l = (r.x - left) / width;
      const t = (r.y - top) / height;
      const cell = {
        left: l,
        right: l + r.width / width,
        top: t,
        bottom: t + r.height / height,
        midX: l + r.width / width / 2,
        midY: t + r.height / height / 2,
        stretch: !!item?.stretch,
      };
      if (block) return { ...cell, spans: [block.span], height: () => block.height };
      return {
        ...cell,
        spans: item.spans,
        height: (span: number) => {
          let h = heights.get(span);
          if (h === undefined) heights.set(span, (h = item.fit(spanWidth(span, column)).height));
          return h;
        },
      };
    });

  const byRows = style === 'rows';
  const ratio = Math.min(byRows ? 5 : 1.9, Math.max(byRows ? 0.35 : 0.8, width / height));
  const wanted = byRows ? options.rows.get(section.id) : undefined;
  const common = cellsFor(columnWidth);
  const fewest = Math.max(...common.map((c) => c.spans[0]));
  const most = Math.max(
    fewest,
    Math.min(MAX_COLUMNS, sum(common.map((c) => c.spans[c.spans.length - 1]))),
  );

  let best: Grid | null = null;
  let bestScore = Infinity;
  for (let columns = fewest; columns <= most; columns++) {
    const cells = nested ? cellsFor(columnFor(columns)) : common;
    const grid = byRows
      ? packRows(cells, columns, ratio, wanted, budget)
      : alignBottoms(packGrid(cells, columns, ratio, budget), cells, 0.3);
    const shape = Math.log(spanWidth(columns, columnWidth) / grid.height / ratio);
    const score = grid.cost + (wanted ? 0.03 : 0.12) * shape * shape;
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  const grid = best!;
  const column = columnFor(grid.columns);
  if (byRows) rows.set(section.id, grid.rows);

  return {
    span: grid.columns,
    width: spanWidth(grid.columns, column) + 2 * PADDING,
    height: grid.height + 2 * PADDING,
    rows,
    place: (x, y) => {
      const places = new Map<string, Rect>();
      grid.slots.forEach((slot, i) => {
        const at = {
          x: Math.round(x + PADDING + slot.column * (column + GAP)),
          y: Math.round(y + PADDING + grid.y[i]),
        };
        if (i < count) {
          const item = section.items[i];
          const size = item.fit(spanWidth(slot.span, column));
          places.set(item.id, {
            ...at,
            width: Math.round(size.width),
            height: Math.round(size.height + grid.extra[i]),
          });
          return;
        }
        const { child, nameHeight, result } = inner[i - count];
        const frame = { x: at.x, y: at.y + nameHeight };
        if (result) {
          places.set(child.id, { ...frame, width: result.width, height: result.height });
          result.place(frame.x, frame.y).forEach((rect, id) => places.set(id, rect));
        } else {
          movedWith(child, frame.x - child.old.x, frame.y - child.old.y).forEach((rect, id) =>
            places.set(id, rect),
          );
        }
      });
      return places;
    },
  };
}

/** Something to space out: a note, picture, drawing or a section inside. */
export interface SpacedBlock {
  id: string;
  /** Where it is now. */
  old: Rect;
  /** Its size after tidying (a section inside may have been tidied). */
  width: number;
  height: number;
}

/** Share of the smaller one two must overlap by to count as side by side or
 *  above each other. Less than that, they keep their angle. */
const IN_LINE = 0.5;
/** Steps at angles this close (radians, about 8°) get one shared angle. */
const SAME_ANGLE = 0.14;

/** Angles close to each other become their average, so stairs that were a
 *  little crooked come out straight. */
function shareAngles(angles: Map<number, number>): Map<number, number> {
  const sorted = [...angles].sort((a, b) => a[1] - b[1]);
  const result = new Map<number, number>();
  let group: Array<[number, number]> = [];
  const close = () => {
    // Averaged as directions, so angles either side of ±180° work too.
    const x = group.reduce((s, [, a]) => s + Math.cos(a), 0);
    const y = group.reduce((s, [, a]) => s + Math.sin(a), 0);
    const mean = Math.atan2(y, x);
    for (const [id] of group) result.set(id, mean);
    group = [];
  };
  for (const entry of sorted) {
    if (group.length && entry[1] - group[0][1] > SAME_ANGLE) close();
    group.push(entry);
  }
  if (group.length) close();
  return result;
}

/**
 * Even spacing: each block keeps its size and its direction from its nearest
 * neighbour, and every gap becomes `gap`. Neighbours side by side get their
 * tops in line, those above each other their left edges; stairs stay stairs.
 * Returns top-left corners, with everything starting at (0, 0).
 */
export function spaceEvenly(
  blocks: ReadonlyArray<SpacedBlock>,
  gap: number,
): { places: Map<string, { x: number; y: number }>; width: number; height: number } {
  const n = blocks.length;
  const places = new Map<string, { x: number; y: number }>();
  if (!n) return { places, width: 0, height: 0 };
  const middle = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  /** Distance between the edges, with the middles breaking ties. */
  const apart = (a: Rect, b: Rect) => {
    const ma = middle(a);
    const mb = middle(b);
    const gx = Math.max(0, Math.abs(ma.x - mb.x) - (a.width + b.width) / 2);
    const gy = Math.max(0, Math.abs(ma.y - mb.y) - (a.height + b.height) / 2);
    return Math.hypot(gx, gy) + 1e-3 * Math.hypot(ma.x - mb.x, ma.y - mb.y);
  };

  // Connect each block to its closest neighbour (a minimum spanning tree),
  // starting from the one at the top left.
  let root = 0;
  blocks.forEach((b, i) => {
    if (b.old.x + b.old.y < blocks[root].old.x + blocks[root].old.y) root = i;
  });
  const parent: number[] = Array(n).fill(-1);
  const distance = blocks.map((b) => apart(blocks[root].old, b.old));
  const from: number[] = Array(n).fill(root);
  const done = new Set([root]);
  const order = [root];
  while (order.length < n) {
    let next = -1;
    for (let i = 0; i < n; i++) {
      if (!done.has(i) && (next < 0 || distance[i] < distance[next])) next = i;
    }
    parent[next] = from[next];
    done.add(next);
    order.push(next);
    for (let i = 0; i < n; i++) {
      if (done.has(i)) continue;
      const d = apart(blocks[next].old, blocks[i].old);
      if (d < distance[i]) {
        distance[i] = d;
        from[i] = next;
      }
    }
  }

  // How each block stands to the one it is connected to.
  const kinds = new Map<number, 'side' | 'stacked' | 'angle'>();
  const angles = new Map<number, number>();
  for (const j of order.slice(1)) {
    const a = blocks[parent[j]].old;
    const b = blocks[j].old;
    const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    const sideBySide = overlapY >= IN_LINE * Math.min(a.height, b.height);
    const stacked = overlapX >= IN_LINE * Math.min(a.width, b.width);
    const kind = sideBySide && !stacked ? 'side' : stacked && !sideBySide ? 'stacked' : 'angle';
    kinds.set(j, kind);
    if (kind === 'angle') {
      const dx = middle(b).x - middle(a).x;
      const dy = middle(b).y - middle(a).y;
      angles.set(j, dx || dy ? Math.atan2(dy, dx) : 0);
    }
  }
  const shared = shareAngles(angles);

  const at: Rect[] = [];
  at[root] = { x: 0, y: 0, width: blocks[root].width, height: blocks[root].height };
  const tooClose = (r: Rect) =>
    at.some(
      (o) =>
        !!o &&
        !(
          r.x >= o.x + o.width + gap - 0.5 ||
          o.x >= r.x + r.width + gap - 0.5 ||
          r.y >= o.y + o.height + gap - 0.5 ||
          o.y >= r.y + r.height + gap - 0.5
        ),
    );

  for (const j of order.slice(1)) {
    const a = blocks[parent[j]].old;
    const b = blocks[j].old;
    const A = at[parent[j]];
    const { width: w, height: h } = blocks[j];
    const kind = kinds.get(j);
    const dx = middle(b).x - middle(a).x;
    const dy = middle(b).y - middle(a).y;

    /** Its place, `extra` further away than the gap asks for. */
    let placeAt: (extra: number) => Rect;
    if (kind === 'side') {
      placeAt = (extra) => ({
        x: dx >= 0 ? A.x + A.width + gap + extra : A.x - gap - w - extra,
        y: A.y,
        width: w,
        height: h,
      });
    } else if (kind === 'stacked') {
      placeAt = (extra) => ({
        x: A.x,
        y: dy >= 0 ? A.y + A.height + gap + extra : A.y - gap - h - extra,
        width: w,
        height: h,
      });
    } else {
      // At an angle, or lying on each other: the same direction between the
      // middles, just far enough apart.
      const angle = shared.get(j) ?? 0;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const along = Math.min(
        Math.abs(ux) > 1e-6 ? ((A.width + w) / 2 + gap) / Math.abs(ux) : Infinity,
        Math.abs(uy) > 1e-6 ? ((A.height + h) / 2 + gap) / Math.abs(uy) : Infinity,
      );
      const m = middle(A);
      placeAt = (extra) => ({
        x: m.x + (along + extra) * ux - w / 2,
        y: m.y + (along + extra) * uy - h / 2,
        width: w,
        height: h,
      });
    }
    // Something else already there: further out in the same direction.
    let rect = placeAt(0);
    const step = Math.max(4, gap / 4);
    for (let k = 1; k <= 5000 && tooClose(rect); k++) rect = placeAt(k * step);
    at[j] = rect;
  }

  const left = Math.min(...at.map((r) => r.x));
  const top = Math.min(...at.map((r) => r.y));
  blocks.forEach((b, i) =>
    places.set(b.id, { x: Math.round(at[i].x - left), y: Math.round(at[i].y - top) }),
  );
  return {
    places,
    width: Math.round(Math.max(...at.map((r) => r.x + r.width)) - left),
    height: Math.round(Math.max(...at.map((r) => r.y + r.height)) - top),
  };
}

function spacedLayout(
  section: TidySection,
  inner: Array<{ child: TidySection; nameHeight: number; result: TidyResult | null }>,
  options: TidyOptions,
  rows: Map<string, number>,
): TidyResult & { span: number } {
  const blocks: SpacedBlock[] = [
    ...section.items.map((i) => ({ id: i.id, old: i.old, width: i.old.width, height: i.old.height })),
    // A section inside counts with its name above it.
    ...inner.map(({ child, nameHeight, result }) => ({
      id: child.id,
      old: { ...child.old, y: child.old.y - nameHeight, height: child.old.height + nameHeight },
      width: result?.width ?? child.old.width,
      height: nameHeight + (result?.height ?? child.old.height),
    })),
  ];
  const spaced = spaceEvenly(blocks, options.gap ?? 40);
  const width = spaced.width + 2 * PADDING;
  return {
    span: Math.max(1, Math.round((width + GAP) / (options.columnWidth + GAP))),
    width,
    height: spaced.height + 2 * PADDING,
    rows,
    place: (x, y) => {
      const places = new Map<string, Rect>();
      for (const item of section.items) {
        const p = spaced.places.get(item.id)!;
        places.set(item.id, { ...item.old, x: x + PADDING + p.x, y: y + PADDING + p.y });
      }
      for (const { child, nameHeight, result } of inner) {
        const p = spaced.places.get(child.id)!;
        const frame = { x: x + PADDING + p.x, y: y + PADDING + p.y + nameHeight };
        if (result) {
          places.set(child.id, { ...frame, width: result.width, height: result.height });
          result.place(frame.x, frame.y).forEach((rect, id) => places.set(id, rect));
        } else {
          movedWith(child, frame.x - child.old.x, frame.y - child.old.y).forEach((rect, id) =>
            places.set(id, rect),
          );
        }
      }
      return places;
    },
  };
}

/** The section and all in it, moved without changing anything else. */
export function movedWith(section: TidySection, dx: number, dy: number): Map<string, Rect> {
  const places = new Map<string, Rect>();
  const move = (r: Rect): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });
  places.set(section.id, move(section.old));
  for (const item of section.items) places.set(item.id, move(item.old));
  for (const { section: child } of section.nested) {
    movedWith(child, dx, dy).forEach((rect, id) => places.set(id, rect));
  }
  return places;
}

/**
 * Push things apart after some of them grew. Two that stood side by side stay
 * side by side, two above each other stay so; only what is in the way moves,
 * to the right or down. Returns how far each one has to move.
 */
export function pushApart(
  before: ReadonlyArray<Rect>,
  after: ReadonlyArray<Rect>,
  space: number,
): Array<{ dx: number; dy: number }> {
  const now = after.map((r) => ({ ...r }));
  const n = now.length;
  for (let round = 0, moved = true; moved && round < 60; round++) {
    moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        // How far j was to the right of i, and below it.
        const right = before[j].x - (before[i].x + before[i].width);
        const below = before[j].y - (before[i].y + before[i].height);
        if (Math.max(right, below) < 0) continue;
        const gap = Math.min(space, Math.max(right, below));
        const a = now[i];
        const b = now[j];
        const apart =
          b.x >= a.x + a.width + gap ||
          a.x >= b.x + b.width + gap ||
          b.y >= a.y + a.height + gap ||
          a.y >= b.y + b.height + gap;
        if (apart) continue;
        if (right >= below) b.x = a.x + a.width + gap;
        else b.y = a.y + a.height + gap;
        moved = true;
      }
    }
  }
  return now.map((r, i) => ({ dx: r.x - after[i].x, dy: r.y - after[i].y }));
}
