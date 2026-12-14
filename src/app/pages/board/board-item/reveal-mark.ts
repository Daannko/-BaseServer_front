import { Mark as TiptapMark, mergeAttributes, type Editor, type JSONContent } from '@tiptap/core';

/** Text that shows and hides other board elements when clicked. */
export interface Reveal {
  /** Elements (or whole sections) the text controls: serverId when the element
   *  is saved, else its client id. */
  targets: string[];
  /** Elements hidden right now. A hidden section lists its contents too, as they
   *  were when it was hidden, so nothing added there later disappears. */
  hidden: string[];
}

const MARK = 'boardReveal';
const ids = (value: string | null) => (value ?? '').split(',').filter(Boolean);

/** Two texts with the same key control the same elements. */
export const revealKey = (reveal: Pick<Reveal, 'targets'>) => reveal.targets.join(',');

export const BoardReveal = TiptapMark.create({
  name: MARK,
  inclusive: false,

  addAttributes() {
    return {
      targets: {
        default: [],
        parseHTML: (el) => ids(el.getAttribute('data-board-reveal')),
        renderHTML: (attrs) => ({ 'data-board-reveal': attrs['targets'].join(',') }),
      },
      hidden: {
        default: [],
        parseHTML: (el) => ids(el.getAttribute('data-hidden')),
        renderHTML: (attrs) =>
          attrs['hidden'].length ? { 'data-hidden': attrs['hidden'].join(',') } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-board-reveal]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ class: 'board-reveal' }, HTMLAttributes), 0];
  },
});

/** Every show/hide text in a note. */
export function revealsIn(content: JSONContent | undefined): Reveal[] {
  const found = new Map<string, Reveal>();
  const visit = (node: JSONContent) => {
    for (const mark of node.marks ?? []) {
      if (mark.type === MARK) found.set(revealKey(mark.attrs as Reveal), mark.attrs as Reveal);
    }
    node.content?.forEach(visit);
  };
  if (content) visit(content);
  return [...found.values()];
}

/** The text of one show/hide link, for labels. */
export function revealText(content: JSONContent | undefined, key: string): string {
  const own = (content?.marks ?? []).some(
    (m) => m.type === MARK && revealKey(m.attrs as Reveal) === key,
  );
  if (own) return content?.text ?? '';
  return (content?.content ?? []).map((c) => revealText(c, key)).join('');
}

type Mark = { type: string; attrs?: Record<string, any> };
/** Returns the mark as it should be: itself for no change, null to remove it. */
type MarkChange = (mark: Mark) => Mark | null;

/** Turns a change of show/hide links into a change of marks. */
export const onReveals =
  (change: (reveal: Reveal) => Reveal | null): MarkChange =>
  (mark) => {
    if (mark.type !== MARK) return mark;
    const reveal = change(mark.attrs as Reveal);
    if (reveal === mark.attrs) return mark;
    return reveal && { type: MARK, attrs: { ...reveal } };
  };

/** Points links at the new ids of elements that were saved, pasted or imported. */
export const onNewIds =
  (newIds: Map<string, string>): MarkChange =>
  (mark) => {
    if (mark.type === 'boardLink') {
      const targetId = newIds.get(mark.attrs?.['targetId']);
      return targetId ? { ...mark, attrs: { ...mark.attrs, targetId } } : mark;
    }
    const map = (list: string[]) => list.map((id) => newIds.get(id) ?? id);
    return onReveals((r) =>
      [...r.targets, ...r.hidden].some((id) => newIds.has(id))
        ? { targets: map(r.targets), hidden: map(r.hidden) }
        : r,
    )(mark);
  };

/** A copy of `content` with its marks changed. Returns `content` itself when
 *  nothing changed. */
export function changeMarks(content: JSONContent, change: MarkChange): JSONContent {
  let changed = false;
  const visit = (node: JSONContent): JSONContent => {
    const next = { ...node };
    if (node.marks) {
      next.marks = node.marks.flatMap((mark) => {
        const to = change(mark);
        if (to !== mark) changed = true;
        return to ?? [];
      });
    }
    if (node.content) next.content = node.content.map(visit);
    return next;
  };
  const next = visit(content);
  return changed ? next : content;
}

/** The same on a note that is open in the editor. Keeps the caret and is not an
 *  undo step. */
export function changeMarksInEditor(editor: Editor, change: MarkChange): void {
  const { tr, schema, doc } = editor.state;
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const mark of node.marks) {
      const json: Mark = { type: mark.type.name, attrs: mark.attrs };
      const to = change(json);
      if (to === json) continue;
      const end = pos + node.nodeSize;
      tr.removeMark(pos, end, mark.type);
      if (to) tr.addMark(pos, end, schema.marks[to.type].create(to.attrs));
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false));
}
