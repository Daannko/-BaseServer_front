import type { JSONContent } from '@tiptap/core';
import { changeMarks, onNewIds, onReveals, revealKey, revealsIn, revealText } from './reveal-mark';

const doc = (...content: JSONContent[]): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }],
});
const link = (text: string, targets: string[], hidden: string[] = []): JSONContent => ({
  type: 'text',
  text,
  marks: [{ type: 'bold' }, { type: 'boardReveal', attrs: { targets, hidden } }],
});

describe('reveal marks', () => {
  it('finds each link once and joins its text', () => {
    const content = doc(link('sco', ['a', 'b']), link('pe', ['a', 'b']), link('other', ['c']));
    expect(revealsIn(content).map(revealKey)).toEqual(['a,b', 'c']);
    expect(revealText(content, 'a,b')).toBe('scope');
  });

  it('keeps the same document when nothing changes', () => {
    const content = doc(link('scope', ['a']));
    expect(changeMarks(content, onReveals((r) => r))).toBe(content);
    expect(changeMarks(content, onNewIds(new Map([['x', 'y']])))).toBe(content);
  });

  it('removes a link and keeps the text with its other marks', () => {
    const next = changeMarks(doc(link('scope', ['a'])), onReveals(() => null));
    expect(next).toEqual(doc({ type: 'text', text: 'scope', marks: [{ type: 'bold' }] }));
  });

  it('follows elements to their new ids', () => {
    const boardLink = (targetId: string): JSONContent => ({
      type: 'text',
      text: 'go',
      marks: [{ type: 'boardLink', attrs: { targetId } }],
    });
    const next = changeMarks(
      doc(link('scope', ['a', 'b'], ['a']), boardLink('a')),
      onNewIds(new Map([['a', 'saved']])),
    );
    expect(next).toEqual(doc(link('scope', ['saved', 'b'], ['saved']), boardLink('saved')));
  });
});
