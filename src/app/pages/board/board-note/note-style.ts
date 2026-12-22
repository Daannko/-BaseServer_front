import { Extension, JSONContent } from '@tiptap/core';
import type { ResolvedPos, Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';

export type LineAlign = 'left' | 'center' | 'right';

/** How text looks that has no style of its own. */
export interface LineStyle {
  size: number;
  align: LineAlign;
  bold: boolean;
  /** null = the normal text colour. */
  color: string | null;
}

/** Looks of the first line of a note and of everything after it. Kept in the
 *  note's document, so changing the default leaves existing notes alone. Notes
 *  from before this existed have none. */
export interface NoteStyle {
  title: LineStyle;
  text: LineStyle;
}

/** What a new note starts as. */
export interface NewNote extends NoteStyle {
  /** Empty lines between the first line and the text. */
  gap: number;
}

export const MAX_GAP = 5;

/** An empty note: a first line, the empty lines and a line for the text. */
export function newNoteDoc({ title, text, gap }: NewNote): JSONContent {
  return {
    type: 'doc',
    attrs: { style: { title, text } },
    content: Array.from({ length: gap + 2 }, () => ({ type: 'paragraph' })),
  };
}

export function styleOf(content: JSONContent | null | undefined): NoteStyle | null {
  return content?.attrs?.['style'] ?? null;
}

/** `content` with the style of another note, or of new ones. */
export function withStyle(content: JSONContent, style: NoteStyle | null): JSONContent {
  if (!style) return content;
  return { ...content, attrs: { style: { title: style.title, text: style.text } } };
}

const NORMAL_COLOR = 'var(--bp-text)';

/** The CSS variables a note's text is styled with (see board-note.component.scss).
 *  `oldSize` is the text size of notes without a style. */
export function styleVars(style: NoteStyle | null, oldSize: number): Record<string, string> {
  if (!style) return { '--note-font-size': `${oldSize}px` };
  const { title, text } = style;
  return {
    '--note-font-size': `${text.size}px`,
    '--note-text-align': text.align,
    '--note-text-color': text.color ?? NORMAL_COLOR,
    '--note-title-size': `${title.size}px`,
    '--note-title-align': title.align,
    '--note-title-color': title.color ?? NORMAL_COLOR,
  };
}

/** Whether a position is in the first line of the note. */
function isInTitle(pos: ResolvedPos): boolean {
  return pos.depth === 1 && pos.index(0) === 0 && pos.parent.type.name === 'paragraph';
}

function isEmptyLine(node: PMNode): boolean {
  return node.type.name === 'paragraph' && node.content.size === 0;
}

/** Holds the style in the document and applies what CSS can't: bold, as a real
 *  mark that can be taken off again, and Enter after the first line. */
export const NoteStyling = Extension.create({
  name: 'noteStyling',

  addGlobalAttributes() {
    return [{ types: ['doc'], attributes: { style: { default: null, rendered: false } } }];
  },

  addKeyboardShortcuts() {
    return {
      /** Goes on in the text style instead of the first line's. In a note with
       *  nothing under its first line yet, over the empty lines to the text. */
      Enter: ({ editor }) => {
        const { doc, selection, tr } = editor.state;
        const { $from, empty } = selection;
        if (!doc.attrs['style'] || !empty || !isInTitle($from)) return false;
        if ($from.parentOffset < $from.parent.content.size) return false;

        let hasText = false;
        doc.forEach((node, _, i) => (hasText ||= i > 0 && !isEmptyLine(node)));
        if (doc.childCount > 1 && !hasText) {
          tr.setSelection(TextSelection.atEnd(doc));
        } else {
          tr.split($from.pos, 1, [{ type: $from.parent.type }]);
        }
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (_transactions, _before, state) => {
          const style = state.doc.attrs['style'] as NoteStyle | null;
          const { $from, empty } = state.selection;
          // Stored marks are what the user chose for the next character.
          if (!style || state.storedMarks || !empty || !isEmptyLine($from.parent)) return null;
          const line = isInTitle($from) ? style.title : style.text;
          return line.bold
            ? state.tr.setStoredMarks([state.schema.marks['bold'].create()])
            : null;
        },
      }),
    ];
  },
});
