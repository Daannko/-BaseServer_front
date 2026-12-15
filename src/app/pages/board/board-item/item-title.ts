import type { JSONContent } from '@tiptap/core';

/** Below this zoom, notes show only their name, big enough to read. */
export const FAR_ZOOM = 0.28;

const cache = new WeakMap<object, string>();

/** Name of a note or section for lists: its first line of text, '' if none. */
export function itemTitle(doc: JSONContent | undefined): string {
  if (!doc || typeof doc !== 'object') return '';
  let title = cache.get(doc);
  if (title === undefined) cache.set(doc, (title = firstLine(doc)));
  return title;
}

const MAX = 80;

function firstLine(node: JSONContent): string {
  const children = node.content ?? [];
  if (!children.some((c) => c.type === 'text')) {
    for (const child of children) {
      const line = firstLine(child);
      if (line) return line;
    }
    return '';
  }
  const text = children.map((c) => (c.type === 'hardBreak' ? '\n' : c.text ?? '')).join('');
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (line.length <= MAX) return line;
  const space = line.lastIndexOf(' ', MAX);
  return line.slice(0, space > MAX / 2 ? space : MAX) + '…';
}
