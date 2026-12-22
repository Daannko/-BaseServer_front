import { squareAround } from './new-item-rect';

describe('squareAround', () => {
  const size = { wanted: 240, smallest: 100, gap: 10 };
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

  it('is centered on the mouse', () => {
    expect(squareAround(500, 300, size, [], [])).toEqual(box(380, 180, 240, 240));
  });

  it('gets smaller next to another note, but not too small', () => {
    expect(squareAround(500, 300, size, [box(590, 0, 200, 600)], [])).toEqual(box(420, 220, 160, 160));
    expect(squareAround(500, 300, size, [box(550, 0, 200, 600)], [])).toBeNull();
    expect(squareAround(500, 300, size, [box(400, 200, 200, 200)], [])).toBeNull();
  });

  it('keeps clear of the edge of a section from both sides', () => {
    expect(squareAround(500, 300, size, [], [box(410, 0, 900, 900)])).toEqual(box(420, 220, 160, 160));
    expect(squareAround(500, 300, size, [], [box(590, 0, 900, 900)])).toEqual(box(420, 220, 160, 160));
    expect(squareAround(500, 300, size, [], [box(0, 0, 900, 900)])).toEqual(box(380, 180, 240, 240));
  });
});
