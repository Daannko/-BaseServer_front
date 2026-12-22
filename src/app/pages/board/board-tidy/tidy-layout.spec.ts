import { layoutSection, movedWith, pushApart, Rect, spaceEvenly, SpacedBlock, TidyItem, TidySection } from './tidy-layout';

/** A note that keeps its height whatever its width. */
function note(id: string, x: number, y: number, width = 600, height = 300): TidyItem {
  const old = { x, y, width, height };
  return { id, old, spans: [1], stretch: true, fit: (w) => ({ width: w, height }) };
}

function section(items: TidyItem[], nested: TidySection['nested'] = []): TidySection {
  const all = [...items.map((i) => i.old), ...nested.map((n) => n.section.old)];
  const x = Math.min(...all.map((r) => r.x)) - 40;
  const y = Math.min(...all.map((r) => r.y)) - 40;
  return {
    id: 's',
    old: {
      x,
      y,
      width: Math.max(...all.map((r) => r.x + r.width)) - x + 40,
      height: Math.max(...all.map((r) => r.y + r.height)) - y + 40,
    },
    items,
    nested,
    arrange: true,
  };
}

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function noOverlaps(places: Map<string, Rect>, ids: string[]): boolean {
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++)
      if (overlap(places.get(ids[i])!, places.get(ids[j])!)) return false;
  return true;
}

describe('tidy layout', () => {
  // Made-up, messy positions: some overlap, some are far apart.
  const messy = () => [
    note('a', 0, 0, 700, 300),
    note('b', 500, 120, 600, 200),
    note('c', 1500, 40, 650, 420),
    note('d', 80, 700, 900, 260),
    note('e', 1300, 650, 560, 180),
    note('f', 2100, 600, 600, 300),
  ];
  const options = { style: 'rows' as const, columnWidth: 600, rows: new Map<string, number>() };

  it('puts every note in the section without overlaps', () => {
    const s = section(messy());
    const result = layoutSection(s, options)!;
    const places = result.place(s.old.x, s.old.y);
    const ids = s.items.map((i) => i.id);
    expect(noOverlaps(places, ids)).toBeTrue();
    for (const id of ids) {
      const r = places.get(id)!;
      expect(r.x).toBeGreaterThanOrEqual(s.old.x);
      expect(r.y).toBeGreaterThanOrEqual(s.old.y);
      expect(r.x + r.width).toBeLessThanOrEqual(s.old.x + result.width);
      expect(r.y + r.height).toBeLessThanOrEqual(s.old.y + result.height);
    }
  });

  it('keeps what was on the left on the left', () => {
    for (const style of ['rows', 'columns', 'mosaic'] as const) {
      const s = section(messy());
      const places = layoutSection(s, { ...options, style })!.place(0, 0);
      expect(places.get('a')!.x).toBeLessThan(places.get('f')!.x);
      expect(places.get('d')!.x).toBeLessThan(places.get('c')!.x);
    }
  });

  it('uses the number of rows picked by hand', () => {
    const s = section(messy());
    for (const rows of [1, 2, 3]) {
      const result = layoutSection(s, { ...options, rows: new Map([['s', rows]]) })!;
      expect(result.rows.get('s')).toBe(rows);
      expect(noOverlaps(result.place(0, 0), s.items.map((i) => i.id))).toBeTrue();
    }
  });

  it('gives the same result for the same board', () => {
    const one = layoutSection(section(messy()), options)!.place(0, 0);
    const two = layoutSection(section(messy()), options)!.place(0, 0);
    expect([...two]).toEqual([...one]);
  });

  it('moves a nested section as a whole when it is not tidied', () => {
    const inner: TidySection = {
      id: 'n',
      old: { x: 1200, y: 1200, width: 800, height: 500 },
      items: [note('x', 1250, 1250, 300, 200)],
      nested: [],
      arrange: false,
    };
    const s = section(messy(), [{ section: inner, nameHeight: 60 }]);
    const places = layoutSection(s, options)!.place(0, 0);
    const frame = places.get('n')!;
    const item = places.get('x')!;
    expect(frame.width).toBe(800);
    expect(item.x - frame.x).toBe(50);
    expect(item.y - frame.y).toBe(50);
  });

  it('returns null for an empty section', () => {
    expect(layoutSection(section([]) as TidySection, options)).toBeNull();
  });

  it('moves a section and everything in it', () => {
    const s = section(messy());
    const moved = movedWith(s, 10, -5);
    expect(moved.get('s')).toEqual({ ...s.old, x: s.old.x + 10, y: s.old.y - 5 });
    expect(moved.get('a')).toEqual({ x: 10, y: -5, width: 700, height: 300 });
  });

  it('pushes aside only what a grown section now covers', () => {
    const before = [
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 150, y: 0, width: 100, height: 100 },
      { x: 0, y: 500, width: 100, height: 100 },
    ];
    const after = [{ x: 0, y: 0, width: 300, height: 100 }, before[1], before[2]];
    const moves = pushApart(before, after, 50);
    expect(moves[0]).toEqual({ dx: 0, dy: 0 });
    expect(moves[1]).toEqual({ dx: 200, dy: 0 });
    expect(moves[2]).toEqual({ dx: 0, dy: 0 });
  });
});

describe('even spacing', () => {
  const block = (id: string, x: number, y: number, width = 200, height = 100): SpacedBlock => ({
    id,
    old: { x, y, width, height },
    width,
    height,
  });
  const rects = (blocks: SpacedBlock[], gap: number) => {
    const { places } = spaceEvenly(blocks, gap);
    return blocks.map((b) => ({ ...places.get(b.id)!, width: b.width, height: b.height }));
  };

  it('makes the steps of stairs equal and keeps their direction', () => {
    // Going down to the right, with gaps of 30, 140 and 70.
    const stairs = [block('a', 0, 0), block('b', 230, 120), block('c', 570, 300), block('d', 840, 450)];
    const r = rects(stairs, 40);
    const steps = r.slice(1).map((b, i) => ({ dx: b.x - r[i].x, dy: b.y - r[i].y }));
    for (const step of steps) {
      expect(step.dx).toBeGreaterThan(0);
      expect(step.dy).toBeGreaterThan(0);
      expect(Math.abs(step.dx - steps[0].dx)).toBeLessThanOrEqual(1);
      expect(Math.abs(step.dy - steps[0].dy)).toBeLessThanOrEqual(1);
    }
  });

  it('gives a row equal gaps and lines up the tops', () => {
    const row = [block('a', 0, 0), block('b', 260, 20, 200, 160), block('c', 900, -15), block('d', 1150, 10)];
    const r = rects(row, 40);
    for (let i = 1; i < r.length; i++) {
      expect(r[i].x - (r[i - 1].x + r[i - 1].width)).toBe(40);
      expect(r[i].y).toBe(r[0].y);
    }
  });

  it('keeps a column a column, with equal gaps', () => {
    const column = [block('a', 0, 0), block('b', 10, 300), block('c', -5, 420), block('d', 0, 900)];
    const r = rects(column, 25);
    for (let i = 1; i < r.length; i++) {
      expect(r[i].y - (r[i - 1].y + r[i - 1].height)).toBe(25);
      expect(r[i].x).toBe(r[0].x);
    }
  });

  it('keeps sizes, leaves no overlaps and keeps the gap everywhere', () => {
    let seed = 3;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const messy = Array.from({ length: 25 }, (_, i) =>
      block('n' + i, Math.round(random() * 3000), Math.round(random() * 2000), 300 + Math.round(random() * 500), 100 + Math.round(random() * 400)),
    );
    const gap = 40;
    const r = rects(messy, gap);
    r.forEach((rect, i) => expect([rect.width, rect.height]).toEqual([messy[i].width, messy[i].height]));
    for (let i = 0; i < r.length; i++) {
      for (let j = i + 1; j < r.length; j++) {
        const a = r[i];
        const b = r[j];
        const apart =
          b.x >= a.x + a.width + gap - 1 || a.x >= b.x + b.width + gap - 1 ||
          b.y >= a.y + a.height + gap - 1 || a.y >= b.y + b.height + gap - 1;
        expect(apart).withContext(`${i} and ${j}`).toBeTrue();
      }
    }
  });

  it('keeps left on the left and top on top for neighbours', () => {
    const r = rects([block('a', 0, 0), block('b', 600, 0), block('c', 0, 500), block('d', 600, 520)], 30);
    expect(r[0].x).toBeLessThan(r[1].x);
    expect(r[2].x).toBeLessThan(r[3].x);
    expect(r[0].y).toBeLessThan(r[2].y);
    expect(r[1].y).toBeLessThan(r[3].y);
  });

  it('lays out a section in this style without changing note sizes', () => {
    const s = section([note('a', 0, 0, 700, 300), note('b', 900, 40, 500, 200), note('c', 100, 700, 600, 260)]);
    const result = layoutSection(s, { style: 'spaced', columnWidth: 600, rows: new Map(), gap: 40 })!;
    const places = result.place(0, 0);
    expect(places.get('a')!.width).toBe(700);
    expect(places.get('b')!.height).toBe(200);
    expect(places.get('b')!.x - (places.get('a')!.x + 700)).toBe(40);
    expect(result.rows.size).toBe(0);
  });
});
