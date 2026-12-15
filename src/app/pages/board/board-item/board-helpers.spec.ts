import { contains, coveredBy, sectionOf } from './containment';
import { itemTitle } from './item-title';
import { outline } from '../board-outline/board-outline.component';
import type { BoardItem } from './board-item.data';
import { BoardHistoryService } from '../board-history.service';

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const text = (...lines: string[]) => ({
  type: 'doc',
  content: lines.map((l) => ({ type: 'paragraph', content: l ? [{ type: 'text', text: l }] : [] })),
});

describe('board helpers', () => {
  it('finds the smallest section around an item', () => {
    const big = box(0, 0, 1000, 1000);
    const small = box(100, 100, 300, 300);
    expect(sectionOf(box(150, 150, 50, 50), [big, small])).toBe(small);
    expect(sectionOf(box(700, 700, 50, 50), [big, small])).toBe(big);
    expect(sectionOf(box(2000, 0, 50, 50), [big, small])).toBeNull();
    // A section only belongs to another when it is fully inside.
    expect(sectionOf(small, [big, small], true)).toBe(big);
    expect(sectionOf(box(900, 900, 300, 300), [big], true)).toBeNull();
  });

  it('measures containment and cover', () => {
    expect(contains(box(0, 0, 10, 10), box(2, 2, 5, 5))).toBeTrue();
    expect(contains(box(0, 0, 10, 10), box(8, 8, 5, 5))).toBeFalse();
    expect(coveredBy(box(0, 0, 10, 10), box(5, 0, 10, 10))).toBe(0.5);
    expect(coveredBy(box(0, 0, 10, 10), box(20, 0, 10, 10))).toBe(0);
  });

  it('names a note by its first line of text', () => {
    expect(itemTitle(text('', '  Streams are lazy  ', 'more') as any)).toBe('Streams are lazy');
    expect(itemTitle(text() as any)).toBe('');
    expect(itemTitle(undefined)).toBe('');
    const long = itemTitle(text('word '.repeat(40)) as any);
    expect(long.length).toBeLessThanOrEqual(81);
    expect(long.endsWith('…')).toBeTrue();
  });

  it('lists notes by section in reading order', () => {
    const item = (id: string, x: number, y: number, w: number, h: number, line: string) =>
      ({ id, x, y, width: w, height: h, content: text(line), name: text(line), hidden: false }) as unknown as BoardItem;
    const left = item('s1', 0, 0, 1000, 1000, 'Left');
    const right = item('s2', 1200, 0, 1000, 1000, 'Right');
    const below = item('s3', 0, 1200, 1000, 500, 'Below');
    const notes = [
      item('n1', 500, 100, 100, 100, 'second'),
      item('n2', 50, 120, 100, 100, 'first'),
      item('n3', 50, 600, 100, 100, 'third'),
      item('n4', 1300, 100, 100, 100, 'right one'),
      item('n5', 5000, 100, 100, 100, 'loose'),
    ];
    const groups = outline(notes, [below, right, left]);
    expect(groups.map((g) => g.title)).toEqual(['Left', 'Right', 'Below', 'Not in a section']);
    expect(groups[0].notes.map((n) => n.title)).toEqual(['first', 'second', 'third']);
    expect(groups[2].notes).toEqual([]);
    expect(groups[3].notes.map((n) => n.title)).toEqual(['loose']);
  });

  it('undoes and redoes a tidy as one step', () => {
    const history = new BoardHistoryService();
    const a = { id: 'a', ...box(0, 0, 10, 10) };
    const b = { id: 'b', ...box(50, 0, 10, 10) };
    history.getItemById = (id) => (id === 'a' ? a : id === 'b' ? b : null);
    const before = [box(0, 0, 10, 10), box(50, 0, 10, 10)];
    const after = [box(5, 5, 20, 20), box(40, 5, 20, 20)];
    Object.assign(a, after[0]);
    Object.assign(b, after[1]);
    history.pushRects([
      { id: 'a', before: before[0], after: after[0] },
      { id: 'b', before: before[1], after: after[1] },
    ]);
    history.undo();
    expect([a, b].map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual(before);
    history.redo();
    expect([a, b].map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual(after);
  });
});
