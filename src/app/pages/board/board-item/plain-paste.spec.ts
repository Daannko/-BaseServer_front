import { Editor } from '@tiptap/core';
import { TextStyle, FontSize, BackgroundColor } from '@tiptap/extension-text-style';
import StarterKit from '@tiptap/starter-kit';
import { PlainPaste, pastePlainText } from './plain-paste';

describe('paste as normal text', () => {
  let editor: Editor;
  const open = (content: string) =>
    (editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit, TextStyle, FontSize, BackgroundColor, PlainPaste],
      content,
    }));
  const paste = (keys: Partial<KeyboardEventInit>) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'new');
    data.setData('text/html', '<h1><b>new</b></h1>');
    const dom = editor.view.dom;
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', ctrlKey: true, bubbles: true, ...keys }));
    dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  };
  afterEach(() => editor.destroy());

  it('keeps the size around it and drops bold and highlight', () => {
    open('<p><strong><span style="font-size: 20px; background-color: red">ab</span></strong></p>');
    editor.commands.setTextSelection(2);
    pastePlainText(editor.view, 'X');
    expect(editor.getHTML()).toContain('</strong></span><span style="font-size: 20px;">X</span><span');
  });

  it('keeps lines and blank lines and reads no formatting signs', () => {
    open('<p>[]</p>');
    editor.commands.setTextSelection(2);
    pastePlainText(editor.view, '**a**\r\n\r\n- b\r\n');
    expect(editor.getText({ blockSeparator: '|' })).toBe('[**a**||- b]');
    expect(editor.getHTML()).not.toContain('strong');
  });

  it('replaces the selection, also in a code block', () => {
    open('<pre><code>one two</code></pre>');
    editor.commands.setTextSelection({ from: 5, to: 8 });
    pastePlainText(editor.view, 'a\nb');
    expect(editor.getHTML()).toContain('<pre><code>one a\nb</code></pre>');
  });

  it('does it on Ctrl+Shift+V and leaves Ctrl+V alone', () => {
    open('<p></p>');
    paste({ shiftKey: true });
    expect(editor.getHTML()).toBe('<p>new</p>');
    editor.commands.setContent('<p></p>');
    paste({});
    expect(editor.getHTML()).toContain('<h1>');
  });
});
