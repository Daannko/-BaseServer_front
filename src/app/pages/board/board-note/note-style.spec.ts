import { Editor, JSONContent } from '@tiptap/core';
import { TextAlign } from '@tiptap/extension-text-align';
import StarterKit from '@tiptap/starter-kit';
import { NewNote, NoteStyling, newNoteDoc, styleOf, styleVars, withStyle } from './note-style';

const start: NewNote = {
  title: { size: 35, align: 'center', bold: true, color: null },
  gap: 1,
  text: { size: 25, align: 'left', bold: false, color: '#ffd54f' },
};

describe('note style', () => {
  let editor: Editor;
  const open = (content: JSONContent) =>
    (editor = new Editor({
      element: document.createElement('div'),
      extensions: [NoteStyling, StarterKit, TextAlign.configure({ types: ['paragraph'] })],
      content,
    }));
  const json = () => editor.getJSON() as JSONContent;
  const type = (text: string) => {
    // The way typed text comes in: with the marks for the next character.
    const { tr, storedMarks, selection } = editor.state;
    const marks = storedMarks ?? selection.$from.marks();
    editor.view.dispatch(tr.replaceSelectionWith(editor.schema.text(text, marks), false));
  };
  const press = (key: string) => {
    const event = new KeyboardEvent('keydown', { key });
    editor.view.someProp('handleKeyDown', (f) => f(editor.view, event));
  };
  const lines = () => json().content!.map((p) => (p.content ?? []).map((t) => t.text).join(''));

  afterEach(() => editor?.destroy());

  it('starts a note without any text, and keeps its style in the document', () => {
    const doc = newNoteDoc(start);
    expect(doc.content).toEqual([{ type: 'paragraph' }, { type: 'paragraph' }, { type: 'paragraph' }]);
    open(doc);
    expect(styleOf(json())).toEqual({ title: start.title, text: start.text });
    expect(styleOf(withStyle({ type: 'doc', content: [] }, start))).toEqual({ title: start.title, text: start.text });
  });

  it('goes from the first line over the empty one to the text', () => {
    open(newNoteDoc(start)).commands.focus('start');
    type('Name');
    press('Enter');
    type('Body');
    press('Enter');
    type('More');
    expect(lines()).toEqual(['Name', '', 'Body', 'More']);
  });

  it('makes only the first line bold, and lets that be taken off', () => {
    open(newNoteDoc(start)).commands.focus('start');
    type('Name');
    press('Enter');
    type('Body');
    const [name, , body] = json().content!;
    expect(name.content![0].marks).toEqual([{ type: 'bold' }]);
    expect(body.content![0].marks).toBeUndefined();

    open(newNoteDoc(start)).commands.focus('start');
    editor.commands.toggleBold();
    type('Name');
    expect(json().content![0].content![0].marks).toBeUndefined();
  });

  it('starts a line in the text style when there is text under the first line', () => {
    open(newNoteDoc(start)).commands.setTextSelection(5);
    type('Body');
    editor.commands.setTextSelection(1);
    editor.commands.setTextAlign('right');
    type('Name');
    press('Enter');
    type('New');
    expect(lines()).toEqual(['Name', 'New', '', 'Body']);
    const [, added] = json().content!;
    expect([added.attrs?.['textAlign'], added.content![0].marks]).toEqual([null, undefined]);
  });

  it('leaves notes without a style alone', () => {
    open({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph' }] }).commands.focus('start');
    type('Name');
    press('Enter');
    type('Next');
    expect(lines()).toEqual(['Name', 'Next', '']);
    expect(styleVars(null, 20)).toEqual({ '--note-font-size': '20px' });
    expect(styleVars(start, 20)['--note-title-size']).toBe('35px');
  });
});
