import { keepOthersVisible, placeBeside } from './place-window';

describe('placeBeside', () => {
  const free = { left: 0, right: 1600 };

  it('goes to the right of the note', () => {
    expect(placeBeside({ left: 100, right: 700 }, { left: 120, right: 300 }, free)).toEqual({ x: 712, width: 580 });
    expect(placeBeside({ left: 100, right: 1200 }, null, free)).toEqual({ x: 1212, width: 376 });
  });

  it('goes next to the selected text when the note fills the screen', () => {
    expect(placeBeside({ left: 50, right: 1550 }, { left: 60, right: 500 }, free)).toEqual({ x: 512, width: 580 });
  });

  it('goes to the left of a note at the right edge', () => {
    expect(placeBeside({ left: 900, right: 1590 }, null, free)).toEqual({ x: 308, width: 580 });
  });

  it('stays on the screen when there is room nowhere, or no note', () => {
    expect(placeBeside({ left: 10, right: 1590 }, null, free)).toEqual({ x: 1008, width: 580 });
    expect(placeBeside(null, null, { left: 0, right: 375 })).toEqual({ x: 12, width: 351 });
    expect(placeBeside({ left: -2000, right: -1400 }, null, free)).toEqual({ x: 12, width: 580 });
  });
});

describe('keepOthersVisible', () => {
  const free = { left: 0, right: 1600 };

  it('leaves a strip of every window under it', () => {
    expect(keepOthersVisible(700, 580, [], free)).toBe(700);
    expect(keepOthersVisible(700, 580, [700], free)).toBe(748);
    expect(keepOthersVisible(700, 580, [700, 748], free)).toBe(652);
    expect(keepOthersVisible(1008, 580, [1008], free)).toBe(960);
  });

  it('gives up where there is no room', () => {
    expect(keepOthersVisible(12, 351, [12], { left: 0, right: 375 })).toBe(12);
  });
});
