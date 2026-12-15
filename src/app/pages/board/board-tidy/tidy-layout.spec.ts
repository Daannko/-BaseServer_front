import { layoutSection, movedWith, pushApart, Rect, TidyItem, TidySection } from './tidy-layout';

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
