import { Mark as TiptapMark, mergeAttributes } from '@tiptap/core';
import { Extension } from '@tiptap/core';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { EditorState, Plugin, PluginKey, Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';

/** Mark linking a span of text to another board element. Clicking the text
 *  (handled in board-note.component) centers the camera on the target.
 *  `targetId` stores the element's serverId when available, else its client id;
 *  resolution (board-main.service) matches either field. */
declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    boardLink: {
      setBoardLink: (attributes: { targetId: string }) => ReturnType;
      unsetBoardLink: () => ReturnType;
    };
  }
}

export const BoardLink = TiptapMark.create({
  name: 'boardLink',
  inclusive: false,

  addOptions() {
    return { HTMLAttributes: { class: 'board-link' } };
  },

  addAttributes() {
    return {
      targetId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-board-link'),
        renderHTML: (attrs) =>
          attrs['targetId'] ? { 'data-board-link': attrs['targetId'] } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-board-link]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes),
      0,
    ];
  },

  addCommands() {
    return {
      setBoardLink:
        (attributes) =>
        ({ commands }) =>
          commands.setMark(this.name, attributes),
      unsetBoardLink:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

/** Click-to-show text: a summary line that shows or hides the blocks under it.
 *  `persist` keeps the open state in the document, so a note reopens as it was
 *  left. Shared by the live editor and the static note renderer. */
export const NoteToggle = [
  Details.configure({ persist: true, HTMLAttributes: { class: 'note-toggle' } }),
  DetailsSummary,
  DetailsContent,
];

const emptyLineSizeKey = new PluginKey('emptyLineFontSize');

/**
 * Visual-only: give the empty paragraph the caret is in the size the next
 * character would actually use (its active/stored fontSize), so the caret line
 * matches what you'd type. Other empty lines are left at the note default — they
 * deliberately do NOT inherit an earlier run's size (e.g. a big headline), which
 * is what made trailing blank lines render huge. No document changes, so nothing
 * is persisted (unlike the old storedMarks system).
 */
export const EmptyLineFontSize = Extension.create({
  name: 'emptyLineFontSize',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: emptyLineSizeKey,
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            const sel = state.selection;
            state.doc.descendants((node, pos) => {
              if (node.type.name !== 'paragraph') return true;
              if (node.content.size > 0) return false;

              let size: string | null = null;
              // Only the caret's own empty line is sized — to the size the next
              // char would use. Non-caret empty lines stay at the note default.
              if (sel.empty && sel.$from.parent === node) {
                const marks = state.storedMarks ?? sel.$from.marks();
                size =
                  (marks.find((m) => m.type.name === 'textStyle')?.attrs?.[
                    'fontSize'
                  ] as string) ?? null;
              }
              if (size) {
                decos.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    style: `font-size: ${size}`,
                  }),
                );
              }
              return false;
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/**
 * Tab handling inside note editors: keep focus in the editor and indent instead
 * of moving to the next focusable element on the page.
 *
 * - In a table: defer to the Table extension's cell navigation.
 * - In a list: Tab sinks (indents) the item, Shift-Tab lifts it. Never a tab
 *   character, even when the item can't go deeper. Code blocks inside a list
 *   follow the code rules below.
 * - Selected text (paragraphs, code blocks): Tab puts a tab in front of every
 *   selected line, Shift-Tab takes one indent off each of them.
 * - Caret only: Tab inserts a tab, Shift-Tab takes the indent off its line.
 */
export const TabIndent = Extension.create({
  name: 'tabIndent',

  addKeyboardShortcuts() {
    const editor = this.editor;
    return {
      Tab: () => {
        // Let the table extension own Tab (move to next cell).
        if (editor.isActive('table')) return false;
        if (editor.isActive('listItem') && !editor.isActive('codeBlock')) {
          editor.commands.sinkListItem('listItem');
          return true;
        }
        const { state, dispatch } = editor.view;
        if (!state.selection.empty) {
          indentLines(state, dispatch);
          return true;
        }
        // The editor renders text with white-space: pre-wrap + tab-size, so the
        // \t shows as indentation and is preserved in the stored content.
        return editor.commands.insertContent('\t');
      },
      'Shift-Tab': () => {
        if (editor.isActive('table')) return false;
        if (editor.isActive('listItem') && !editor.isActive('codeBlock')) {
          editor.commands.liftListItem('listItem');
          return true;
        }
        const { state, dispatch } = editor.view;
        outdentLines(state, dispatch);
        // Swallow even when there was nothing to remove, so focus stays here.
        return true;
      },
    };
  },
});

type Dispatch = (tr: Transaction) => void;

/** Start and end of every line the selection touches. A line is a text block,
 *  or a part of one split by a hard break (Shift+Enter) or, in a code block, a
 *  newline. A selection ending at the very start of a line leaves that line
 *  out, as code editors do. */
function selectedLines(state: EditorState): Array<{ start: number; end: number }> {
  const { from, to } = state.selection;
  const lines: Array<{ start: number; end: number }> = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const contentStart = pos + 1;
    const starts = [contentStart];
    node.forEach((child, offset) => {
      const childPos = contentStart + offset;
      if (child.type.name === 'hardBreak') {
        starts.push(childPos + child.nodeSize);
      } else if (child.isText && node.type.spec.code) {
        for (let i = child.text!.indexOf('\n'); i !== -1; i = child.text!.indexOf('\n', i + 1)) {
          starts.push(childPos + i + 1);
        }
      }
    });
    const blockEnd = contentStart + node.content.size;
    starts.forEach((start, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] - 1 : blockEnd;
      if (start > to || end < from) return;
      if (start === to && from < to) return;
      lines.push({ start, end });
    });
    return false;
  });
  return lines;
}

/** Tab in front of every selected line. */
export function indentLines(state: EditorState, dispatch?: Dispatch): boolean {
  const lines = selectedLines(state);
  if (!lines.length) return false;
  if (dispatch) {
    const tr = state.tr;
    // Back to front, so earlier positions stay valid.
    for (const { start } of lines.reverse()) tr.insertText('\t', start);
    dispatch(tr.scrollIntoView());
  }
  return true;
}

/** One indent off every selected line: a tab, or up to 4 spaces. */
export function outdentLines(state: EditorState, dispatch?: Dispatch): boolean {
  const tr = state.tr;
  for (const { start, end } of selectedLines(state).reverse()) {
    const head = state.doc.textBetween(start, Math.min(start + 4, end));
    const width = head.startsWith('\t') ? 1 : /^[ \u00a0]*/.exec(head)![0].length;
    if (width) tr.delete(start, start + width);
  }
  if (!tr.docChanged) return false;
  dispatch?.(tr.scrollIntoView());
  return true;
}
