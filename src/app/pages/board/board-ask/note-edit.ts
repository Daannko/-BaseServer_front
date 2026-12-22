import type { JSONContent } from '@tiptap/core';
import { Fragment, Node as PMNode, Schema, Slice } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { ReplaceStep } from '@tiptap/pm/transform';
import { align, gaps, words } from './align';
import { fromMarkdown, hasOuterBlanks, tableGrid, toMarkdown } from './note-markdown';

/**
 * Finds the part of a note a request is about and builds the note with that
 * part replaced. Documents are never changed in place.
 */

/** Blocks from `start` to `end`, of which only `from` to `to` is meant. */
export interface Target {
  start: number;
  end: number;
  from: number;
  to: number;
  blocks: JSONContent[];
  /** The text the model gets. */
  markdown: string;
  before: string;
  after: string;
  /** What was selected, when `markdown` had to be more than that. */
  focus?: string;
}

/** What new text needs to know about the note it goes into. */
export interface EditOptions {
  /** Room for a table, in note pixels. */
  textWidth: number;
  /** Size and language for new code blocks (Options popup). */
  codeFontSize: string | null;
  codeLanguage: string | null;
}

export interface EditResult {
  doc: JSONContent;
  /** The replaced blocks as they are now. */
  blocks: JSONContent[];
  /** Links to board elements that were in the old text only. */
  lostLinks: string[];
  /** A table with merged cells was rebuilt without them. */
  lostMerges: boolean;
}

/** Text around a selection sent along for context, in characters. */
const CONTEXT = 1500;

/** Nodes that hold blocks, so blocks in them can be swapped for others. */
const CONTAINERS = new Set(['doc', 'tableCell', 'tableHeader', 'detailsContent', 'listItem', 'blockquote']);
const LISTS = new Set(['bulletList', 'orderedList']);

// ── Finding the text ────────────────────────────────────────────────────────

export function wholeNote(doc: PMNode): Target {
  return makeTarget(doc, 0, doc.content.size, 0, doc.content.size);
}

/** The blocks a selection touches, null when it holds no text. */
export function selectedPart(doc: PMNode, selection: Selection): Target | null {
  if (selection instanceof CellSelection) return selectedCells(doc, selection);

  let from = -1;
  let to = -1;
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.isText) return;
    if (from < 0) from = Math.max(selection.from, pos);
    to = Math.min(selection.to, pos + node.nodeSize);
  });
  if (from < 0 || !doc.textBetween(from, to).trim()) return null;

  // A double click takes the space after the word too. Left out here, it can't
  // get lost in the answer.
  const selected = doc.textBetween(from, to, '\n', '\n');
  if (!doc.resolve(from).parent.type.spec.code) from += /^ */.exec(selected)![0].length;
  if (!doc.resolve(to).parent.type.spec.code) to -= / *$/.exec(selected)![0].length;

  const [$from, $to] = [doc.resolve(from), doc.resolve(to)];
  let depth = $from.sharedDepth(to);
  while (!CONTAINERS.has($from.node(depth).type.name)) depth--;

  const start = $from.before(depth + 1);
  const end = $to.after(depth + 1);
  const [first, last] = [$from.node(depth + 1), $to.node(depth + 1)];
  // Text can be cut anywhere, a list between its items, the rest not at all.
  const cutFrom = first.isTextblock ? from : LISTS.has(first.type.name) ? $from.before(depth + 2) : start;
  const cutTo = last.isTextblock ? to : LISTS.has(last.type.name) ? $to.after(depth + 2) : end;
  const target = makeTarget(
    doc,
    start,
    end,
    cutFrom <= start + 1 ? start : cutFrom,
    cutTo >= end - 1 ? end : cutTo,
  );
  const focus = doc.textBetween(from, to, '\n', '\n');
  if (focus !== doc.textBetween(target.from, target.to, '\n', '\n').trim()) {
    if (!first.isTextblock || !last.isTextblock) target.focus = focus;
  }
  return target;
}

/** The same text selected in a later version of the note. Null when the note was
 *  edited on both sides of it, or across one of its ends. */
export function followSelection(before: PMNode, now: PMNode, selection: Selection): Selection | null {
  const start = before.content.findDiffStart(now.content);
  if (start === null) return Selection.fromJSON(now, selection.toJSON());
  let { a: end, b: endNow } = before.content.findDiffEnd(now.content)!;
  // Repeated text can make the two ends cross.
  const overlap = start - Math.min(end, endNow);
  if (overlap > 0) {
    end += overlap;
    endNow += overlap;
  }
  const { from, to } = selection;
  const isBefore = end <= from;
  const isInside = start >= from && end <= to;
  if (start >= to) return Selection.fromJSON(now, selection.toJSON());
  if ((!isBefore && !isInside) || !(selection instanceof TextSelection)) return null;
  const shift = endNow - end;
  return TextSelection.create(now, isBefore ? from + shift : from, to + shift);
}

function selectedCells(doc: PMNode, selection: CellSelection): Target {
  const start = selection.$anchorCell.before(-1);
  const table = doc.nodeAt(start)!;
  const target = makeTarget(doc, start, start + table.nodeSize, start, start + table.nodeSize);
  const rows: string[][] = [];
  let row: unknown = null;
  let cells = 0;
  selection.forEachCell((cell, pos) => {
    const parent = doc.resolve(pos).before();
    if (parent !== row) rows.push([]);
    row = parent;
    rows[rows.length - 1].push(cell.textBetween(0, cell.content.size, ' ', ' '));
    cells++;
  });
  let all = 0;
  table.forEach((r) => (all += r.childCount));
  if (cells < all) target.focus = rows.map((r) => r.join(' | ')).join('\n');
  return target;
}

function makeTarget(doc: PMNode, start: number, end: number, from: number, to: number): Target {
  const parts: JSONContent[] = [];
  eachBlock(doc, start, end, (node, pos) => {
    const lo = Math.max(0, from - pos - 1);
    const hi = Math.min(node.content.size, to - pos - 1);
    const cut = from > pos || to < pos + node.nodeSize ? node.cut(lo, hi) : node;
    parts.push(cut.toJSON());
  });

  // A few words of a heading are words, not a heading.
  const only = parts.length === 1 ? parts[0] : null;
  const words = only && only.type === 'heading' && (from > start || to < end);
  return {
    start,
    end,
    from,
    to,
    blocks: words ? [{ ...only, type: 'paragraph', attrs: {} }] : parts,
    markdown: toMarkdown(words ? [{ ...only, type: 'paragraph' }] : parts),
    before: from > 0 ? toMarkdown(doc.cut(0, from).toJSON().content ?? []).slice(-CONTEXT) : '',
    after:
      to < doc.content.size
        ? toMarkdown(doc.cut(to, doc.content.size).toJSON().content ?? []).slice(0, CONTEXT)
        : '',
  };
}

function eachBlock(doc: PMNode, start: number, end: number, visit: (node: PMNode, pos: number) => void): void {
  const parent = doc.resolve(start);
  let pos = start;
  for (let i = parent.index(); pos < end; i++) {
    const node = parent.parent.child(i);
    visit(node, pos);
    pos += node.nodeSize;
  }
}

// ── Building the new note ───────────────────────────────────────────────────

/** The note with the target replaced by markdown from the model, or null when
 *  the result can't stand there (a table inside a table cell). */
export function replacePart(
  schema: Schema,
  doc: PMNode,
  target: Target,
  markdown: string,
  options: EditOptions,
): EditResult | null {
  const isLine = !markdown.trim().includes('\n');
  const fresh = fromMarkdown(isLine ? markdown.trim() : markdown, hasOuterBlanks(target.blocks));
  const look = lookOf(target.blocks) ?? lookOf(doc.toJSON().content ?? []) ?? {};
  const blocks = new Reconciler(look, options, target.blocks).run(target.blocks, fresh);

  try {
    const nodes = blocks.map((b) => schema.nodeFromJSON(b));
    if (hasTableInTable(doc, target.start, nodes)) return null;
    const next = splice(schema, doc, target.start, target.end, joinEnds(doc, target, nodes));
    const [had, has] = [linksIn(target.blocks), linksIn(blocks)];
    return {
      doc: next.toJSON(),
      blocks,
      lostLinks: [...had].filter(([key]) => !has.has(key)).map(([, text]) => text),
      lostMerges: count(target.blocks, isMerged) > count(blocks, isMerged),
    };
  } catch {
    return null;
  }
}

/** The note with markdown added right under the target. */
export function insertAfter(
  schema: Schema,
  doc: PMNode,
  target: Target,
  markdown: string,
  options: EditOptions,
): JSONContent | null {
  const look = lookOf(target.blocks) ?? lookOf(doc.toJSON().content ?? []) ?? {};
  const blocks = new Reconciler(look, options, target.blocks).run([], fromMarkdown(markdown));
  try {
    const nodes = blocks.map((b) => schema.nodeFromJSON(b));
    if (hasTableInTable(doc, target.start, nodes)) return null;
    return splice(schema, doc, target.end, target.end, nodes).toJSON();
  } catch {
    return null;
  }
}

function hasTableInTable(doc: PMNode, pos: number, nodes: PMNode[]): boolean {
  const $pos = doc.resolve(pos);
  let inTable = false;
  for (let d = $pos.depth; d > 0; d--) inTable ||= $pos.node(d).type.name === 'table';
  return inTable && nodes.some((n) => n.type.name === 'table');
}

/** Throws when the nodes are not allowed there. */
function splice(schema: Schema, doc: PMNode, start: number, end: number, nodes: PMNode[]): PMNode {
  const $start = doc.resolve(start);
  const emptied = start === $start.start() && end === $start.end() && !nodes.length;
  const content = Fragment.from(emptied ? [schema.nodes['paragraph'].create()] : nodes);
  const result = new ReplaceStep(start, end, new Slice(content, 0, 0)).apply(doc);
  if (!result.doc) throw new Error(result.failed ?? 'Does not fit');
  result.doc.check();
  return result.doc;
}

/** Puts back what a selection left of the first and last block: as one line
 *  with the new text where both are text, else as blocks of their own. */
function joinEnds(doc: PMNode, target: Target, nodes: PMNode[]): PMNode[] {
  const { start, end, from, to } = target;
  const first = doc.nodeAt(start)!;
  const last = doc.resolve(end).nodeBefore!;
  const left = from > start ? first.cut(0, from - start - 1) : null;
  const right = to < end ? last.cut(to - (end - last.nodeSize) - 1) : null;
  const out = [...nodes];

  // Text replaced by nothing or by text: still one block.
  if (left && right && !out.length && first === last) return [left.copy(left.content.append(right.content))];

  if (left) {
    const joined = out.length ? join(left, out[0], left) : null;
    if (joined) out[0] = joined;
    else if (!isBlankRest(left)) out.unshift(trimRest(left, 'end'));
  }
  if (right) {
    const at = out.length - 1;
    // `right` may only be drawn in when the text before it is not the untouched rest.
    const joined = nodes.length ? join(out[at], right, left && nodes.length === 1 ? left : right) : null;
    if (joined) out[at] = joined;
    else if (!isBlankRest(right)) out.push(trimRest(right, 'start'));
  }
  return out;
}

/** Two halves as one block in the shape of `shape`, if they go together. */
function join(a: PMNode, b: PMNode, shape: PMNode): PMNode | null {
  const isCode = (n: PMNode) => !!n.type.spec.code;
  const sameText = a.isTextblock && b.isTextblock && isCode(a) === isCode(b);
  // New headings stay headings instead of melting into half a line.
  const other = shape === a ? b : a;
  const plain = other.type === shape.type || other.type.name === 'paragraph';
  if (sameText && plain) return shape.copy(a.content.append(b.content));
  if (LISTS.has(a.type.name) && a.type === b.type) return a.copy(a.content.append(b.content));
  return null;
}

function isBlankRest(node: PMNode): boolean {
  return node.isTextblock ? !node.textContent.trim() : !node.childCount;
}

/** Without the line break or spaces the selection stopped at. */
function trimRest(node: PMNode, side: 'start' | 'end'): PMNode {
  if (!node.isTextblock) return node;
  const text = node.textBetween(0, node.content.size, '', '\ufffc');
  if (node.type.spec.code) {
    if (side === 'end' && /\n[ \t]*$/.test(text)) return node.cut(0, text.search(/\n[ \t]*$/));
    if (side === 'start' && text.startsWith('\n')) return node.cut(1);
    return node;
  }
  return side === 'end'
    ? node.cut(0, text.trimEnd().length)
    : node.cut(text.length - text.trimStart().length);
}

// ── Keeping the look ────────────────────────────────────────────────────────

/** Text style new text gets: what most of the text around it has. */
interface Look {
  fontSize?: string;
  fontFamily?: string;
  color?: string;
}

type Mark = { type: string; attrs?: Record<string, any> };

/** Marks markdown can't carry. */
const OWN_MARKS = new Set(['textStyle', 'boardLink', 'boardReveal']);
const LINK_MARKS = new Set(['boardLink', 'boardReveal']);
const HEADING_SCALE: Record<number, number> = { 1: 1.6, 2: 1.35, 3: 1.17 };

export function lookOf(blocks: JSONContent[]): Look | null {
  const total: Record<keyof Look, Map<string | undefined, number>> = {
    fontSize: new Map(),
    fontFamily: new Map(),
    color: new Map(),
  };
  let length = 0;
  walk(blocks, (node) => {
    if (node.type === 'codeBlock') return false;
    if (!node.text) return true;
    const n = node.text.trim().length;
    const style = node.marks?.find((m) => m.type === 'textStyle')?.attrs ?? {};
    for (const key of Object.keys(total) as Array<keyof Look>) {
      const value = style[key] ?? undefined;
      total[key].set(value, (total[key].get(value) ?? 0) + n);
    }
    length += n;
    return true;
  });
  if (!length) return null;
  const top = (key: keyof Look) =>
    [...total[key]].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  const [color, colored] = top('color');
  return {
    fontSize: top('fontSize')[0],
    fontFamily: top('fontFamily')[0],
    // One colored word must not color all of the new text.
    color: colored === length ? color : undefined,
  };
}

function lookMarks(look: Look, scale = 1): Mark[] {
  const size = look.fontSize ? parseFloat(look.fontSize) : NaN;
  const attrs = {
    ...(look.fontFamily && { fontFamily: look.fontFamily }),
    ...(look.color && { color: look.color }),
    ...(size && { fontSize: `${Math.round(size * scale)}px` }),
  };
  return Object.keys(attrs).length ? [{ type: 'textStyle', attrs }] : [];
}

/** Gives new blocks the look of the ones they replace. Blocks that say the same
 *  are taken over untouched, changed ones keep the style of the words that
 *  stayed, and the rest gets the look of the text around. */
class Reconciler {
  private readonly codeSize: string | null;

  constructor(
    private look: Look,
    private options: EditOptions,
    private target: JSONContent[],
  ) {
    let size: string | null = null;
    walk(target, (node) => {
      if (node.type === 'codeBlock') size ??= node.attrs?.['fontSize'] ?? null;
      return true;
    });
    this.codeSize = options.codeFontSize ?? size ?? look.fontSize ?? null;
  }

  run(old: JSONContent[], fresh: JSONContent[]): JSONContent[] {
    const [a, b] = [old.map(keyOf), fresh.map(keyOf)];
    const pairs = align(a, b);
    const out: JSONContent[] = new Array(fresh.length);
    for (const [i, j] of pairs) out[j] = old[i];
    for (const [startA, endA, startB, endB] of gaps(pairs, old.length, fresh.length)) {
      let next = startA;
      for (let j = startB; j < endB; j++) {
        const i = this.findPartner(old, fresh[j], next, endA, endA - startA === endB - startB ? startA + j - startB : -1);
        if (i >= 0) next = i + 1;
        out[j] = i >= 0 ? this.adapt(old[i], fresh[j]) : this.dress(fresh[j]);
      }
    }
    return out;
  }

  /** The old block a new one is a version of, -1 for none. `opposite` is the
   *  one at the same place when as many went as came. */
  private findPartner(old: JSONContent[], node: JSONContent, from: number, to: number, opposite: number): number {
    if (opposite >= from && kindOf(old[opposite]) === kindOf(node)) return opposite;
    let best = -1;
    let score = 0.35;
    for (let i = from; i < to; i++) {
      if (kindOf(old[i]) !== kindOf(node)) continue;
      const like = similarity(textOf(old[i]), textOf(node));
      if (like > score) [best, score] = [i, like];
    }
    return best;
  }

  /** `fresh` with everything of `old` that still applies. */
  private adapt(old: JSONContent, fresh: JSONContent): JSONContent {
    switch (kindOf(fresh)) {
      case 'text':
        return {
          ...fresh,
          attrs: { ...(old.type === fresh.type && old.attrs), ...pick(old.attrs, 'textAlign'), ...fresh.attrs },
          ...(fresh.content && {
            content:
              old.type !== fresh.type && fresh.type === 'heading'
                ? this.dressText(fresh)
                : this.carryMarks(old.content ?? [], fresh.content),
          }),
        };
      case 'codeBlock':
        return {
          ...fresh,
          attrs: { ...old.attrs, language: fresh.attrs?.['language'] ?? old.attrs?.['language'] ?? null },
        };
      case 'table':
        return this.adaptTable(old, fresh);
      default:
        return {
          ...fresh,
          attrs: { ...(old.type === fresh.type && old.attrs), ...fresh.attrs },
          content: this.within(old).run(old.content ?? [], fresh.content ?? []),
        };
    }
  }

  /** For the contents of a block: new text in it looks like the rest of it. */
  private within(old: JSONContent): Reconciler {
    const look = lookOf([old]);
    return look ? new Reconciler(look, this.options, this.target) : this;
  }

  private adaptTable(old: JSONContent, fresh: JSONContent): JSONContent {
    if (isMerged(old)) return this.within(old).dress(fresh);
    const [before, after] = [old.content ?? [], fresh.content ?? []];
    const cols = after[0]?.content?.length ?? 0;
    const oldCols = before[0]?.content?.length ?? 0;
    const headerRow = !!before[0]?.content?.every((c) => c.type === 'tableHeader');
    const headerCol =
      before.every((r) => r.content?.[0]?.type === 'tableHeader') && !(headerRow && before.length === 1);
    const widths =
      cols === oldCols
        ? before[0].content!.map((c) => c.attrs?.['colwidth'] ?? null)
        : this.columnWidths(fresh);

    const rows = this.within(old).run(before, after);
    return {
      type: 'table',
      ...(old.attrs && { attrs: old.attrs }),
      content: rows.map((row, r) => ({
        ...row,
        content: (row.content ?? []).map((cell, c) => ({
          ...cell,
          type: (headerRow && r === 0) || (headerCol && c === 0) ? 'tableHeader' : 'tableCell',
          attrs: { ...cell.attrs, colwidth: widths[c] ?? null },
        })),
      })),
    };
  }

  /** A block with nothing to go by gets the look of the text around it. */
  private dress(node: JSONContent): JSONContent {
    switch (kindOf(node)) {
      case 'text':
        return node.content ? { ...node, content: this.dressText(node) } : node;
      case 'codeBlock':
        return {
          ...node,
          attrs: {
            language: node.attrs?.['language'] ?? this.options.codeLanguage,
            fontSize: this.codeSize,
          },
        };
      case 'table': {
        const widths = this.columnWidths(node);
        return {
          ...node,
          content: node.content?.map((row) => ({
            ...row,
            content: row.content?.map((cell, c) => ({
              ...cell,
              attrs: { ...cell.attrs, colwidth: widths[c] },
              content: cell.content?.map((n) => this.dress(n)),
            })),
          })),
        };
      }
      default:
        return node.content ? { ...node, content: node.content.map((n) => this.dress(n)) } : node;
    }
  }

  private dressText(node: JSONContent): JSONContent[] {
    const scale = node.type === 'heading' ? HEADING_SCALE[node.attrs?.['level']] ?? 1 : 1;
    const marks = lookMarks(this.look, scale);
    return (node.content ?? []).map((n) =>
      n.type === 'text' && marks.length ? { ...n, marks: [...(n.marks ?? []), ...marks] } : n,
    );
  }

  /** Columns as wide as the note, wider where there is more text. */
  private columnWidths(table: JSONContent): number[][] {
    const grid = tableGrid(table);
    const weights = (grid[0] ?? []).map((_, c) => {
      const longest = Math.max(...grid.map((row) => (row[c] ? textOf(row[c]!).length : 0)));
      return Math.min(40, Math.max(8, longest));
    });
    const total = weights.reduce((a, b) => a + b, 0);
    return weights.map((w) => [Math.max(1, Math.floor((this.options.textWidth * w) / total))]);
  }

  /** Puts sizes, colors and board links back on the words that stayed. New
   *  words take the style of what they stand next to, but not its link. */
  private carryMarks(old: JSONContent[], fresh: JSONContent[]): JSONContent[] {
    const [oldChars, freshChars] = [charsOf(old), charsOf(fresh)];
    const text = (chars: Char[]) => chars.map((c) => c.ch).join('');
    const [a, b] = [words(text(oldChars)), words(text(freshChars))];
    const kept = new Map(align(a, b).map(([i, j]) => [j, i]));
    const startsA = starts(a);

    const styleOnly = (marks: Mark[]): Mark[] => marks.filter((m) => !LINK_MARKS.has(m.type));
    let style: Mark[] = oldChars.length
      ? styleOnly(ownMarks(oldChars[0]))
      : lookMarks(this.look);
    const out: Char[] = [];
    let at = 0;
    b.forEach((word, j) => {
      const i = kept.get(j);
      for (let k = 0; k < word.length; k++) {
        const char = freshChars[at++];
        let own = style;
        if (i !== undefined) {
          own = ownMarks(oldChars[startsA[i] + k]);
          style = styleOnly(own);
        }
        out.push({ ...char, marks: [...char.marks, ...own] });
      }
    });
    return joinChars(out);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function walk(nodes: JSONContent[], visit: (node: JSONContent) => boolean): void {
  for (const node of nodes) if (visit(node) && node.content) walk(node.content, visit);
}

function count(nodes: JSONContent[], match: (node: JSONContent) => boolean): number {
  let n = 0;
  walk(nodes, (node) => {
    if (match(node)) n++;
    return true;
  });
  return n;
}

function isMerged(node: JSONContent): boolean {
  if (node.type !== 'table') return false;
  return count(node.content ?? [], (n) => n.attrs?.['colspan'] > 1 || n.attrs?.['rowspan'] > 1) > 0;
}

/** Same key: same content, whatever it looks like. */
function keyOf(node: JSONContent): string {
  if (node.type === 'tableRow') {
    return JSON.stringify((node.content ?? []).map((cell) => toMarkdown(cell.content ?? [])));
  }
  if (node.type === 'tableCell' || node.type === 'tableHeader') return toMarkdown(node.content ?? []);
  return `${kindOf(node)} ${toMarkdown([node])}`;
}

/** Blocks of one kind can be versions of each other. */
function kindOf(node: JSONContent): string {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'detailsSummary':
      return 'text';
    case 'bulletList':
    case 'orderedList':
      return 'list';
    case 'tableCell':
    case 'tableHeader':
      return 'cell';
    default:
      return node.type ?? '';
  }
}

function textOf(node: JSONContent): string {
  return node.text ?? (node.content ?? []).map(textOf).join(' ');
}

/** Share of words two texts have in common, 0 to 1. */
function similarity(a: string, b: string): number {
  const [x, y] = [a, b].map((t) => words(t.toLowerCase()).filter((w) => w.trim()));
  const longest = Math.max(x.length, y.length);
  return longest ? align(x, y).length / longest : 1;
}

/** Text of every link to board elements in the blocks, by what it points to. */
function linksIn(blocks: JSONContent[]): Map<string, string> {
  const links = new Map<string, string>();
  walk(blocks, (node) => {
    for (const mark of node.marks ?? []) {
      if (!LINK_MARKS.has(mark.type)) continue;
      const key = `${mark.type} ${mark.attrs?.['targetId'] ?? mark.attrs?.['targets']}`;
      links.set(key, (links.get(key) ?? '') + (node.text ?? ''));
    }
    return true;
  });
  return links;
}

function pick(attrs: Record<string, any> | undefined, key: string): Record<string, any> {
  return attrs?.[key] != null ? { [key]: attrs[key] } : {};
}

/** One UTF-16 unit of text, or a line break, with its marks. */
interface Char {
  ch: string;
  marks: Mark[];
  isBreak?: boolean;
}

function charsOf(nodes: JSONContent[]): Char[] {
  return nodes.flatMap((n): Char[] =>
    n.type === 'text'
      ? n.text!.split('').map((ch) => ({ ch, marks: (n.marks ?? []) as Mark[] }))
      : [{ ch: '\n', marks: [], isBreak: true }],
  );
}

function ownMarks(char: Char): Mark[] {
  return char.marks.filter((m) => OWN_MARKS.has(m.type));
}

function joinChars(chars: Char[]): JSONContent[] {
  const out: JSONContent[] = [];
  let lastKey = '';
  for (const { ch, marks, isBreak } of chars) {
    const key = isBreak ? '' : JSON.stringify(marks);
    if (isBreak) out.push({ type: 'hardBreak' });
    else if (key === lastKey) out[out.length - 1].text += ch;
    else out.push({ type: 'text', text: ch, ...(marks.length && { marks }) });
    lastKey = key;
  }
  return out;
}

function starts(list: string[]): number[] {
  let at = 0;
  return list.map((word) => (at += word.length) - word.length);
}
