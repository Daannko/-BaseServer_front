import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Autocorrect, correctWord } from './autocorrect';
import { LONG_WORDS } from './autocorrect-words';

describe('autocorrect', () => {
  it('fixes common typos and keeps a capital first letter', () => {
    expect(correctWord('teh')).toBe('the');
    expect(correctWord('Teh')).toBe('The');
    expect(correctWord('dont')).toBe("don't");
    expect(correctWord('diffrent')).toBe('different');
    expect(correctWord('possitions')).toBe('positions');
    expect(correctWord('overriden')).toBe('overridden');
    expect(correctWord('Mehtods')).toBe('Methods');
  });

  it('leaves right words, names, abbreviations and Polish alone', () => {
    const fine = `method methods exiting treads compete i JVM JDK camelCase hashCode TEH procesor
      adres nie jest ponieważ interfejs klasa`.split(/\s+/);
    for (const word of [...fine, ...LONG_WORDS]) expect(correctWord(word)).withContext(word).toBeNull();
  });

  describe('in an editor', () => {
    let editor: Editor;
    let on = true;

    const open = (content: string) => {
      editor = new Editor({
        element: document.createElement('div'),
        extensions: [StarterKit, Autocorrect.configure({ enabled: () => on })],
        content,
      });
      editor.commands.focus('end');
    };
    const type = (text: string) => {
      for (const char of text) {
        const { from, to } = editor.state.selection;
        const handled = editor.view.someProp('handleTextInput', (f) =>
          f(editor.view, from, to, char, () => editor.state.tr),
        );
        if (!handled) editor.view.dispatch(editor.state.tr.insertText(char));
      }
    };
    const press = (key: string, init: KeyboardEventInit = {}) =>
      editor.view.someProp('handleKeyDown', (f) =>
        f(editor.view, new KeyboardEvent('keydown', { key, ...init })),
      );

    beforeEach(() => (on = true));
    afterEach(() => editor.destroy());

    it('corrects when the word is finished, and keeps its formatting', () => {
      open('<p></p>');
      type('use teh diffrent');
      expect(editor.getText()).toBe('use the diffrent');
      type(', ok');
      expect(editor.getText()).toBe('use the different, ok');

      editor.commands.setContent('<p><strong>objcet</strong></p>');
      editor.commands.focus('end');
      type(' ');
      expect(editor.getHTML()).toContain('<strong>object');
    });

    it('does nothing when switched off', () => {
      on = false;
      open('<p></p>');
      type('teh ');
      expect(editor.getText()).toBe('teh ');
    });

    it('stays out of code and of names joined to other text', () => {
      open('<pre><code></code></pre>');
      editor.commands.setTextSelection(1);
      type('teh ');
      expect(editor.getText().trim()).toBe('teh');
      editor.commands.setContent('<p><code>teh</code></p>');
      editor.commands.focus('end');
      type(' ');
      expect(editor.getText()).toBe('teh ');
      editor.commands.setContent('<p></p>');
      type('arr.lenght my_lenght ');
      expect(editor.getText()).toBe('arr.lenght my_lenght ');
    });

    it('puts the typed word back and then leaves it alone', () => {
      open('<p></p>');
      type('recieve ');
      expect(editor.getText()).toBe('receive ');
      expect(press('Backspace')).toBeTrue();
      expect(editor.getText()).toBe('recieve ');
      type('recieve ');
      expect(editor.getText()).toBe('recieve recieve ');

      type('adress ');
      expect(press('z', { ctrlKey: true })).toBeTrue();
      expect(editor.getText()).toBe('recieve recieve adress ');
    });
  });
});
