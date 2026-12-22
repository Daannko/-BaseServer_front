import { Extension } from '@tiptap/core';
import { Fragment, Mark, Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** Ctrl+Shift+V pastes only the text. ProseMirror's own version of it still
 *  reads formatting signs in the text, takes over bold from around the caret
 *  and drops blank lines. */
export const PlainPaste = Extension.create({
  name: 'plainPaste',

  addProseMirrorPlugins() {
    let plain = false;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: (_view, event) => {
              plain =
                event.shiftKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v';
              return false;
            },
            keyup: () => {
              plain = false;
              return false;
            },
          },
          handlePaste: (view, event) => {
            if (!plain) return false;
            plain = false;
            return pastePlainText(view, event.clipboardData?.getData('text/plain') ?? '');
          },
        },
      }),
    ];
  },
});

/** Puts text in place of the selection. It gets the font, size and color of the
 *  text around it and nothing else. False when there is no text. */
export function pastePlainText(view: EditorView, pasted: string): boolean {
  const text = pasted.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!text) return false;
  const { state } = view;
  const { schema, selection } = state;
  const tr = state.tr;

  if (selection.$from.parent.type.spec.code && selection.$from.sameParent(selection.$to)) {
    tr.insertText(text);
  } else {
    const marks = textStyleAt(
      state.storedMarks ??
        (selection.empty ? selection.$from.marks() : (state.doc.nodeAt(selection.from)?.marks ?? [])),
    );
    const lines = text
      .split('\n')
      .map((line) => schema.nodes['paragraph'].create(null, line ? schema.text(line, marks) : null));
    // Open at both ends: the first and last line join the text around them.
    tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1));
    tr.setStoredMarks(marks);
  }
  view.dispatch(tr);
  return true;
}

function textStyleAt(marks: readonly Mark[]): Mark[] {
  return marks
    .filter((mark) => mark.type.name === 'textStyle')
    .map((mark) => mark.type.create({ ...mark.attrs, backgroundColor: null }));
}
