import type { JSONContent } from '@tiptap/core';
import { TestBed } from '@angular/core/testing';
import { Node as PMNode, Schema } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { NoteRenderService } from '../board-note/note-render.service';
import { lineDiff } from './line-diff';
import { EditOptions, insertAfter, replacePart, selectedPart, Target, wholeNote } from './note-edit';
import { fromMarkdown, toMarkdown } from './note-markdown';

const text = (value: string, ...marks: any[]): JSONContent =>
  marks.length ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const p = (...content: Array<JSONContent | string>): JSONContent => ({
  type: 'paragraph',
  ...(content.length && { content: content.map((c) => (typeof c === 'string' ? text(c) : c)) }),
});
const size = (fontSize: string) => ({ type: 'textStyle', attrs: { fontSize } });
const code = (value: string, attrs: object = {}): JSONContent => ({
  type: 'codeBlock',
  attrs: { language: 'java', fontSize: '14px', ...attrs },
  content: [text(value)],
});
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const ul = (...items: string[]): JSONContent => ({ type: 'bulletList', content: items.map((i) => li(p(i))) });
const table = (rows: string[][], attrs: object = {}): JSONContent => ({
  type: 'table',
  content: rows.map((row, r) => ({
    type: 'tableRow',
    content: row.map((c) => ({ type: r ? 'tableCell' : 'tableHeader', attrs, content: [c ? p(c) : p()] })),
  })),
});

const OPTIONS: EditOptions = { textWidth: 600, codeFontSize: null, codeLanguage: null };

describe('Ask AI note edits', () => {
  let schema: Schema;
  beforeEach(() => (schema = TestBed.inject(NoteRenderService).schema));

  const make = (...content: JSONContent[]): PMNode => schema.nodeFromJSON({ type: 'doc', content });
  /** Selection over the first place `value` is found in one text block. */
  const select = (doc: PMNode, value: string, until = value): Target => {
    const find = (what: string) => {
      let found = -1;
      doc.descendants((node, pos) => {
        const at = node.isTextblock ? node.textContent.indexOf(what) : -1;
        if (found < 0 && at >= 0) found = pos + 1 + at;
      });
      return found;
    };
    return selectedPart(doc, TextSelection.create(doc, find(value), find(until) + until.length))!;
  };
  /** Content without the attributes and marks a test is not about. */
  const bare = (node: JSONContent): any =>
    node.type === 'text'
      ? node.text
      : [node.type, ...(node.content ?? []).map(bare)];
  const replaced = (doc: PMNode, target: Target, markdown: string, options = OPTIONS) => {
    const result = replacePart(schema, doc, target, markdown, options)!;
    return { ...result, bare: bare(result.doc).slice(1), content: result.doc.content! };
  };

  describe('markdown', () => {
    const cases: Record<string, JSONContent[]> = {
      'lines and blank lines': [p('one'), p(), p('two'), p('\tindented')],
      marks: [
        p('a ', text('bold', { type: 'bold' }), ' ', text('both', { type: 'bold' }, { type: 'italic' }), ' x'),
        p(text('x', { type: 'italic' }), text('y', { type: 'strike' }), text('z', { type: 'underline' })),
        p('call ', text('a|b`c', { type: 'code' }), ' now'),
      ],
      'text that looks like formatting': [
        p('2 * 3 * 4 and *stars*'),
        p('- no list'),
        p('1. no list'),
        p('# no heading'),
        p('a_b_c <u>x</u> [x](https://a.b) \\n'),
        p('---'),
        p('> x'),
      ],
      'break in a line': [p('a', { type: 'hardBreak' }, 'b')],
      code: [code('if (a) {\n\n\treturn `x`;\n}'), code('```\nx\n```')],
      lists: [
        {
          type: 'bulletList',
          content: [li(p('a'), { type: 'orderedList', content: [li(p('b')), li(p('c'), code('x\n  y'))] }), li(p('d'))],
        },
      ],
      quote: [{ type: 'blockquote', content: [p('a'), p(), p('b')] }],
      'click-to-show text': [
        {
          type: 'details',
          attrs: { open: true },
          content: [
            { type: 'detailsSummary', content: [text('More')] },
            { type: 'detailsContent', content: [p('a'), ul('b')] },
          ],
        },
      ],
      table: [table([['A', 'B|C'], ['', '- 5']]), p('after')],
    };
    for (const [name, blocks] of Object.entries(cases)) {
      it(`survives there and back: ${name}`, () => {
        const before = make(...blocks);
        const after = make(...fromMarkdown(toMarkdown(blocks), true));
        const plain = (doc: PMNode) =>
          JSON.parse(JSON.stringify(doc.toJSON()).replace(/"fontSize":"14px"/g, '"fontSize":null'));
        expect(plain(after)).toEqual(plain(before));
      });
    }

    it('reads what models write', () => {
      const blocks = fromMarkdown('Intro\n\n| A | B |\n|:--|--:|\n| 1 |\n\n```js\nx\n```\n\n- a\n\n- b\n');
      expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'codeBlock', 'bulletList']);
      expect(blocks[1].content!.map((r) => r.content!.length)).toEqual([2, 2]);
      expect(blocks[2].attrs).toEqual({ language: 'javascript' });
      expect(blocks[3].content!.length).toBe(2);
    });

    it('makes no links to scripts', () => {
      expect(bare(fromMarkdown('[x](javascript:alert)')[0])).toEqual(['paragraph', '[x](javascript:alert)']);
    });
  });

  it('turns a code block into a table the size of the text around', () => {
    const doc = make(p(text('Title', size('20px'))), code('a = 1\nb = 2'), p('end'));
    const target = select(doc, 'a = 1\nb = 2');
    expect(target.markdown).toBe('```java\na = 1\nb = 2\n```');
    expect([target.before.trim(), target.after.trim()]).toEqual(['Title', 'end']);

    const { content } = replaced(doc, target, '\n| Name | Value |\n|---|---|\n| a | 1 |\n| b | 2 |\n');
    expect(content.map((n) => n.type)).toEqual(['paragraph', 'table', 'paragraph']);
    const cell = content[1].content![1].content![0];
    expect(cell.content![0].content![0].marks![0].attrs!['fontSize']).toBe('20px');
    const widths = content[1].content![0].content!.map((c) => c.attrs!['colwidth'][0]);
    expect(widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
  });

  it('splits a code block around the lines that became a table', () => {
    const doc = make(code('one\ntwo\nthree'));
    const target = select(doc, 'two');
    expect(target.markdown).toBe('```java\ntwo\n```');
    const { bare: out, content } = replaced(doc, target, '| A |\n|---|\n| 2 |');
    expect(out.map((n: any) => n[0])).toEqual(['codeBlock', 'table', 'codeBlock']);
    expect([out[0][1], out[2][1]]).toEqual(['one', 'three']);
    expect(content[2].attrs).toEqual({ language: 'java', fontSize: '14px' });
  });

  it('puts changed code back into its block', () => {
    const doc = make(code('one\ntwo\nthree'));
    expect(replaced(doc, select(doc, 'two'), '```java\n2\n```').content).toEqual([
      code('one\n2\nthree'),
    ]);
  });

  it('changes words inside a line and keeps its style and links', () => {
    const link = { type: 'boardLink', attrs: { targetId: 'n1' } };
    const doc = make(p(text('See ', size('30px')), text('the maps note', size('30px'), link), text(' for more', size('30px'))));
    const target = select(doc, 'See ');
    expect(target.markdown).toBe('See');
    expect(bare(replaced(doc, target, 'Look at\n').doc)[1].slice(1)).toEqual(['Look at ', 'the maps note', ' for more']);

    const whole = replaced(doc, wholeNote(doc), 'See the maps note for **much** more');
    const runs = whole.content[0].content!;
    expect(runs.map((r) => r.text)).toEqual(['See ', 'the maps note', ' for ', 'much', ' more']);
    expect(runs[1].marks!.some((m) => m.type === 'boardLink')).toBeTrue();
    expect(runs[3].marks!.map((m) => m.type)).toContain('textStyle');
    expect(whole.lostLinks).toEqual([]);
    expect(replaced(doc, wholeNote(doc), 'Nothing').lostLinks).toEqual(['the maps note']);
  });

  it('leaves untouched blocks exactly as they were', () => {
    const headline = p(text('Big', size('60px'), { type: 'bold' }));
    const doc = make(headline, p(text('smal text', size('20px'))), ul('a'));
    const { doc: next } = replaced(doc, wholeNote(doc), '**Big**\nsmall text\n- a');
    expect(next.content![0]).toEqual(doc.toJSON().content[0]);
    expect(next.content![2]).toEqual(doc.toJSON().content[2]);
    expect(next.content![1].content).toEqual([text('small text', size('20px'))].map((n) => ({ ...n, marks: jasmine.anything() as any })));
    expect(next.content![1].content![0].marks![0].attrs!['fontSize']).toBe('20px');
  });

  it('works on the list items the selection touches', () => {
    const doc = make(ul('a', 'bb', 'cc', 'd'));
    const target = select(doc, 'b', 'c');
    expect(target.markdown).toBe('- bb\n- cc');
    expect(replaced(doc, target, '- x').bare).toEqual([bare(ul('a', 'x', 'd'))]);
    const out = replaced(doc, target, '| A |\n|---|').bare;
    expect(out.map((n: any) => n[0])).toEqual(['bulletList', 'table', 'bulletList']);
  });

  it('joins a selection across lines with what is left of them', () => {
    const doc = make(p('one two'), p('three four'));
    const target = select(doc, 'two', 'three');
    expect(replaced(doc, target, 'X').bare).toEqual([['paragraph', 'one ', 'X', ' four']].map(() => ['paragraph', 'one X four']));
    expect(replaced(doc, target, '').bare).toEqual([['paragraph', 'one'], ['paragraph', 'four']]);
    expect(replaced(doc, wholeNote(doc), '').bare).toEqual([['paragraph']]);
  });

  it('keeps the shape of a table and points out the selected cells', () => {
    const doc = make(table([['A', 'B'], ['1', '2']], { colwidth: [200] }));
    const cells: number[] = [];
    doc.descendants((n, pos) => void (n.type.name.startsWith('table') && n.type.name !== 'table' && n.type.name !== 'tableRow' && cells.push(pos)));
    const target = selectedPart(doc, CellSelection.create(doc, cells[2], cells[3]))!;
    expect(target.focus).toBe('1 | 2');
    const { content } = replaced(doc, target, '| A | B |\n|---|---|\n| 1 | 3 |\n| 4 | 5 |');
    expect(content[0].content!.length).toBe(3);
    content[0].content!.forEach((r) => r.content!.forEach((c) => expect(c.attrs!['colwidth']).toEqual([200])));
  });

  it('refuses a table inside a table cell', () => {
    const doc = make(table([['A'], ['word']]));
    expect(replacePart(schema, doc, select(doc, 'word'), '| x |\n|---|', OPTIONS)).toBeNull();
    expect(insertAfter(schema, doc, select(doc, 'word'), '| x |\n|---|', OPTIONS)).toBeNull();
  });

  it('adds an answer under the block it is about', () => {
    const doc = make(p('one two'), p('three'));
    const next = insertAfter(schema, doc, select(doc, 'one'), 'Answer\n\n- a', OPTIONS)!;
    expect(bare(next).slice(1)).toEqual([['paragraph', 'one two'], ['paragraph', 'Answer'], bare(ul('a')), ['paragraph', 'three']]);
  });

  it('ignores a selection without text', () => {
    const doc = make(p('a'), p(), p('b'));
    expect(selectedPart(doc, TextSelection.create(doc, 4))).toBeNull();
  });

  it('shows changes like git', () => {
    const rows = lineDiff(['a', 'b', 'c', 'd', 'e', 'the old line', 'f'], ['a', 'b', 'c', 'd', 'e', 'the new line', 'f', 'g']);
    expect(rows.map((r) => r.kind)).toEqual(['same', 'same', 'same', 'same', 'same', 'removed', 'added', 'same', 'added']);
    expect(rows[5].parts.filter((x) => x.changed).map((x) => x.text)).toEqual(['old']);
    const long = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    expect(lineDiff(long, [...long, 'x'])[0]).toEqual({ kind: 'skipped', parts: [], count: 17 });
  });
});
