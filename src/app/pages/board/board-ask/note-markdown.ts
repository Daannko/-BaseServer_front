import type { JSONContent } from '@tiptap/core';

/**
 * Note content as markdown and back, for sending notes to the AI model.
 *
 * Notes put every line in its own paragraph and use empty paragraphs as blank
 * lines, so here one line of text is one paragraph. What markdown has no words
 * for (sizes, colors, links to board elements, merged cells) is left out;
 * note-edit.ts puts it back from the text being replaced.
 */

type Mark = { type: string; attrs?: Record<string, any> };

// ── Note → markdown ─────────────────────────────────────────────────────────

export function toMarkdown(nodes: JSONContent[]): string {
  return nodes.map(blockToMarkdown).join('\n');
}

function blockToMarkdown(node: JSONContent): string {
  const kids = node.content ?? [];
  switch (node.type) {
    case 'paragraph':
      return protectLine(inlineToMarkdown(kids));
    case 'heading':
      return `${'#'.repeat(node.attrs?.['level'] ?? 1)} ${inlineToMarkdown(kids)}`;
    case 'codeBlock': {
      const text = kids.map((k) => k.text ?? '').join('');
      const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
      const fence = '`'.repeat(longest + 1);
      const language = node.attrs?.['language'];
      return `${fence}${language && language !== 'plaintext' ? language : ''}\n${text}\n${fence}`;
    }
    case 'bulletList':
    case 'orderedList':
      return kids
        .map((item, i) => {
          const marker =
            node.type === 'orderedList' ? `${(node.attrs?.['start'] ?? 1) + i}. ` : '- ';
          return marker + indent(toMarkdown(item.content ?? []));
        })
        .join('\n');
    case 'blockquote':
      return toMarkdown(kids).replace(/^/gm, '> ');
    case 'horizontalRule':
      return '---';
    case 'table':
      return tableToMarkdown(node);
    case 'details': {
      const [summary, body] = kids;
      return [
        `<details><summary>${inlineToMarkdown(summary?.content ?? [])}</summary>`,
        toMarkdown(body?.content ?? []),
        '</details>',
      ].join('\n');
    }
    default:
      return node.type === 'text' ? inlineToMarkdown([node]) : toMarkdown(kids);
  }
}

/** Every line but the first moved under its list item. Lines of code too: the
 *  same amount comes off them again when read back. */
function indent(text: string): string {
  return text.replace(/\n(?=.)/g, '\n    ');
}

function tableToMarkdown(table: JSONContent): string {
  const grid = tableGrid(table).map((row) =>
    row.map((cell) =>
      cell
        ? toMarkdown(cell.content ?? []).replace(/\|/g, '\\|').replace(/\n/g, '<br>')
        : '',
    ),
  );
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  const [head = [], ...rows] = grid;
  return [line(head), `|${head.map(() => '---|').join('')}`, ...rows.map(line)].join('\n');
}

/** Cells by row and column. The places a merged cell covers hold null. */
export function tableGrid(table: JSONContent): Array<Array<JSONContent | null>> {
  const rows = table.content ?? [];
  const grid: Array<Array<JSONContent | null | undefined>> = rows.map(() => []);
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row.content ?? []) {
      while (grid[r][c] !== undefined) c++;
      const { colspan = 1, rowspan = 1 } = cell.attrs ?? {};
      for (let i = r; i < Math.min(r + rowspan, rows.length); i++) {
        for (let j = c; j < c + colspan; j++) grid[i][j] = i === r && j === c ? cell : null;
      }
      c += colspan;
    }
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  return grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? null));
}

/** Marks that markdown has a sign for, outermost first. */
const SIGNS: Record<string, [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  strike: ['~~', '~~'],
  underline: ['<u>', '</u>'],
};
const MARK_ORDER = ['link', 'bold', 'italic', 'strike', 'underline', 'code'];

function inlineToMarkdown(nodes: JSONContent[]): string {
  // Neighbours that only differ in size or color are one run here.
  const runs: Array<{ text: string; marks: Mark[]; key: string }> = [];
  for (const node of nodes) {
    const marks = ((node.marks ?? []) as Mark[])
      .filter((m) => MARK_ORDER.includes(m.type))
      .sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
    const text = node.type === 'hardBreak' ? '\n' : node.text ?? '';
    const key = JSON.stringify(marks.map((m) => [m.type, m.attrs?.['href']]));
    const last = runs[runs.length - 1];
    if (last?.key === key) last.text += text;
    else runs.push({ text, marks, key });
  }

  let out = '';
  const open: Array<{ key: string; close: string }> = [];
  const closeTo = (depth: number) => {
    if (open.length <= depth) return;
    // A closing sign after a space would not close anything.
    const space = /\s*$/.exec(out)![0];
    out = out.slice(0, out.length - space.length);
    while (open.length > depth) out += open.pop()!.close;
    out += space;
  };
  for (const run of runs) {
    // Signs around spaces alone mean nothing either.
    const marks = run.text.trim() ? run.marks : [];
    const keys = marks.map((m) => m.type + (m.attrs?.['href'] ?? ''));
    let shared = 0;
    while (shared < open.length && open[shared].key === keys[shared]) shared++;
    closeTo(shared);

    const code = marks[marks.length - 1]?.type === 'code';
    const space = code ? '' : /^\s*/.exec(run.text)![0];
    if (marks.length > shared) out += space;
    marks.slice(shared).forEach((mark, i) => {
      if (mark.type === 'code') return;
      const [start, close] =
        mark.type === 'link' ? ['[', `](${mark.attrs?.['href']})`] : SIGNS[mark.type];
      out += start;
      open.push({ key: keys[shared + i], close });
    });
    const text = marks.length > shared ? run.text.slice(space.length) : run.text;
    out += code ? codeSpan(text) : protectInline(text);
  }
  closeTo(0);
  return out.replace(/\n/g, '<br>');
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$|^ .* $/.test(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

/** Text that would read as formatting gets backslashes, other text stays as
 *  it is: fewer signs for the model to trip over. */
function protectInline(text: string): string {
  const read = parseInline(text);
  const plain = read.length <= 1 && (read[0]?.text ?? '') === text && !read[0]?.marks;
  return plain ? text : text.replace(/[\\`*_~[\]<]/g, '\\$&');
}

/** The same for a line that would start a list, a heading and so on. */
function protectLine(text: string): string {
  return text
    .replace(/^(\s*)(#{1,6}\s|[-*+]\s|>|```|~~~|([-*_])\3{2,}\s*$|<\/?details)/, '$1\\$2')
    .replace(/^(\s*\d+)([.)]\s)/, '$1\\$2');
}

// ── Markdown → note ─────────────────────────────────────────────────────────

/** Placeholder for a blank line until it is known if the note keeps it. */
const BLANK: JSONContent = { type: 'blank' };

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)[^`]*$/;
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
const DETAILS = /^\s*<details\b[^>]*>/i;
const DETAILS_END = /<\/details>\s*$/i;

/**
 * Note content for markdown text. Models like to put blank lines around tables,
 * code and lists; those are dropped unless `keepBlanks` is set, which is for
 * text that had blank lines there to begin with.
 */
export function fromMarkdown(markdown: string, keepBlanks = false): JSONContent[] {
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  return settleBlanks(parseBlocks(lines), keepBlanks);
}

/** Whether these blocks have blank lines next to a table, list, code and so on,
 *  or at their start or end. */
export function hasOuterBlanks(nodes: JSONContent[]): boolean {
  const blank = (n: JSONContent | undefined) => n?.type === 'paragraph' && !n.content?.length;
  return nodes.some(
    (n, i) => blank(n) && [nodes[i - 1], nodes[i + 1]].some((next) => next?.type !== 'paragraph'),
  );
}

function settleBlanks(blocks: JSONContent[], keep: boolean): JSONContent[] {
  const isText = (n: JSONContent | undefined) => n?.type === 'paragraph';
  return blocks.flatMap((node, i) => {
    if (node !== BLANK) return node;
    let before = i;
    while (blocks[before] === BLANK) before--;
    let after = i;
    while (blocks[after] === BLANK) after++;
    return keep || (isText(blocks[before]) && isText(blocks[after])) ? paragraph([]) : [];
  });
}

function paragraph(content: JSONContent[]): JSONContent {
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

function parseBlocks(lines: string[]): JSONContent[] {
  const out: JSONContent[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      out.push(BLANK);
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const [, margin, sign, language] = fence;
      const closing = new RegExp(`^\\s*\\${sign[0]}{${sign.length},}\\s*$`);
      let end = i + 1;
      while (end < lines.length && !closing.test(lines[end])) end++;
      const text = lines
        .slice(i + 1, end)
        .map((l) => (l.startsWith(margin) ? l.slice(margin.length) : l))
        .join('\n');
      out.push({
        type: 'codeBlock',
        attrs: { language: language ? languageId(language) : null },
        ...(text && { content: [{ type: 'text', text }] }),
      });
      i = end + 1;
      continue;
    }

    if (DETAILS.test(line)) {
      let depth = 0;
      let end = i;
      for (; end < lines.length; end++) {
        depth += (lines[end].match(/<details\b/gi) ?? []).length;
        depth -= (lines[end].match(/<\/details>/gi) ?? []).length;
        if (depth <= 0) break;
      }
      out.push(parseDetails(lines.slice(i, end + 1).join('\n')));
      i = end + 1;
      continue;
    }

    if (line.includes('|') && isTableRule(lines[i + 1])) {
      const rows = [tableCells(line)];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(tableCells(lines[i++]));
      }
      out.push(buildTable(rows));
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const content = parseInline(heading[2]);
      out.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        ...(content.length && { content }),
      });
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push({ type: 'horizontalRule' });
      i++;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        inner.push(lines[i++].replace(/^\s*> ?/, ''));
      }
      out.push({ type: 'blockquote', content: orEmpty(settleBlanks(parseBlocks(inner), true)) });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const [list, next] = parseList(lines, i);
      out.push(list);
      i = next;
      continue;
    }

    out.push(paragraph(parseInline(line)));
    i++;
  }
  return out;
}

function orEmpty(blocks: JSONContent[]): JSONContent[] {
  return blocks.length ? blocks : [paragraph([])];
}

function width(space: string): number {
  return space.replace(/\t/g, '    ').length;
}

/** The list starting at `start`, and the line after it. */
function parseList(lines: string[], start: number): [JSONContent, number] {
  const [, margin, firstMarker] = LIST_ITEM.exec(lines[start])!;
  const base = width(margin);
  const ordered = /\d/.test(firstMarker);
  const items: JSONContent[] = [];
  let i = start;
  while (i < lines.length) {
    const match = LIST_ITEM.exec(lines[i]);
    if (!match || width(match[1]) !== base || /\d/.test(match[2]) !== ordered) break;
    const body = [match[4]];
    i++;
    // Deeper lines belong to the item, blank ones only when more of it follows.
    for (; i < lines.length; i++) {
      let next = i;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next >= lines.length || width(/^\s*/.exec(lines[next])![0]) < base + 2) break;
      body.push(lines[i]);
    }
    items.push({ type: 'listItem', content: itemContent(body) });
    // A blank line between two items of the same list.
    let next = i;
    while (next < lines.length && !lines[next].trim()) next++;
    const following = next > i && next < lines.length ? LIST_ITEM.exec(lines[next]) : null;
    if (following && width(following[1]) === base && /\d/.test(following[2]) === ordered) i = next;
  }
  const first = parseInt(firstMarker, 10);
  return [
    {
      type: ordered ? 'orderedList' : 'bulletList',
      ...(ordered && first !== 1 && { attrs: { start: first } }),
      content: items,
    },
    i,
  ];
}

function itemContent([first, ...rest]: string[]): JSONContent[] {
  const depth = Math.min(
    ...rest.filter((l) => l.trim()).map((l) => width(/^\s*/.exec(l)![0])),
  );
  const inner = rest.map((l) => {
    const space = /^\s*/.exec(l)![0];
    return ' '.repeat(Math.max(0, width(space) - depth)) + l.slice(space.length);
  });
  const blocks = settleBlanks(parseBlocks([first, ...inner]), false);
  // An item starts with a line of text, even when that is empty.
  return blocks[0]?.type === 'paragraph' ? blocks : [paragraph([]), ...blocks];
}

function parseDetails(source: string): JSONContent {
  const inner = source.replace(DETAILS, '').replace(DETAILS_END, '');
  const match = /^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(inner);
  const summary = parseInline((match?.[1] ?? '').trim()).filter((n) => n.type === 'text');
  const body = (match ? inner.slice(match[0].length) : inner).replace(/^\n|\n$/g, '');
  return {
    type: 'details',
    attrs: { open: true },
    content: [
      { type: 'detailsSummary', ...(summary.length && { content: summary }) },
      { type: 'detailsContent', content: orEmpty(settleBlanks(parseBlocks(body.split('\n')), false)) },
    ],
  };
}

function isTableRule(line: string | undefined): boolean {
  if (!line?.includes('-') || !line.includes('|')) return false;
  return tableCells(line).every((c) => /^:?-+:?$/.test(c));
}

function tableCells(line: string): string[] {
  const cells = line.trim().replace(/^\|/, '').split(/(?<!\\)\|/);
  // The last sign closes the row, so nothing follows it.
  if (cells.length > 1 && !cells[cells.length - 1].trim()) cells.pop();
  return cells.map((c) => c.trim().replace(/\\\|/g, '|'));
}

function buildTable(rows: string[][]): JSONContent {
  const cols = Math.max(...rows.map((r) => r.length));
  return {
    type: 'table',
    content: rows.map((row, r) => ({
      type: 'tableRow',
      content: Array.from({ length: cols }, (_, c) => ({
        type: r === 0 ? 'tableHeader' : 'tableCell',
        content: cellContent(row[c] ?? ''),
      })),
    })),
  };
}

function cellContent(text: string): JSONContent[] {
  const lines = text.split(/<br\s*\/?>/i);
  // One line is text: "- 5" or "# 1" in a cell is no list or heading.
  if (lines.length === 1) return [paragraph(parseInline(text))];
  const blocks = settleBlanks(parseBlocks(lines), true);
  return orEmpty(blocks.filter((b) => b.type !== 'table'));
}

const LANGUAGES: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', html: 'xml', svg: 'xml', cs: 'csharp',
  'c#': 'csharp', 'c++': 'cpp', yml: 'yaml', md: 'markdown', kt: 'kotlin', rb: 'ruby', rs: 'rust',
  golang: 'go', text: 'plaintext', txt: 'plaintext', plain: 'plaintext',
};

function languageId(name: string): string {
  const id = name.toLowerCase();
  return LANGUAGES[id] ?? id;
}

/** Formatting inside a line, tried in this order at every position. */
const INLINE: Array<{ re: RegExp; mark?: string }> = [
  { re: /\\([!-/:-@[-`{-~])/y },
  { re: /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/y, mark: 'code' },
  { re: /<br\s*\/?>|\n/iy, mark: 'break' },
  { re: /<u>([\s\S]+?)<\/u>/iy, mark: 'underline' },
  { re: /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/y, mark: 'bold' },
  { re: /(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)/y, mark: 'bold' },
  { re: /~~(?=\S)([\s\S]*?\S)~~/y, mark: 'strike' },
  { re: /(?<![\w*])\*(?=[^\s*])((?:\*\*[\s\S]*?\*\*|[^*])*?[^\s*]|(?:[^*]*?)\*\*[^*]+\*\*)\*(?![\w*])/y, mark: 'italic' },
  { re: /(?<!\w)_(?=[^\s_])([\s\S]*?[^\s])_(?!\w)/y, mark: 'italic' },
  { re: /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/iy, mark: 'link' },
];

function parseInline(text: string, marks: Mark[] = []): JSONContent[] {
  const out: JSONContent[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain, ...(marks.length && { marks }) });
    plain = '';
  };
  for (let i = 0; i < text.length; ) {
    let hit: { match: RegExpExecArray; mark?: string } | null = null;
    // Letters and digits never start formatting.
    if (!/[\p{L}\p{N} ]/u.test(text[i])) {
      for (const { re, mark } of INLINE) {
        re.lastIndex = i;
        const match = re.exec(text);
        if (match && !(mark && marks.some((m) => m.type === mark))) {
          hit = { match, mark };
          break;
        }
      }
    }
    if (!hit) {
      plain += text[i++];
      continue;
    }
    const { match, mark } = hit;
    i += match[0].length;
    if (!mark) {
      plain += match[1];
      continue;
    }
    flush();
    if (mark === 'break') {
      out.push({ type: 'hardBreak' });
    } else if (mark === 'code') {
      const code = /^ [\s\S]*[^ ][\s\S]* $/.test(match[2]) ? match[2].slice(1, -1) : match[2];
      // Code takes no bold, italic or strike.
      const kept = marks.filter((m) => m.type === 'link' || m.type === 'underline');
      out.push({ type: 'text', text: code, marks: [...kept, { type: 'code' }] });
    } else {
      const next = mark === 'link' ? { type: 'link', attrs: { href: match[2] } } : { type: mark };
      out.push(...parseInline(match[1], [...marks, next]));
    }
  }
  flush();
  return out;
}
