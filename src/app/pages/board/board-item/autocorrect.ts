import { Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import { LONG_WORDS, REAL_WORDS, TYPOS } from './autocorrect-words';

const LONG_WORD_SET: ReadonlySet<string> = new Set(LONG_WORDS);

/** `typed` is `word` with one letter missing, one extra or two swapped, away
 *  from both ends: endings differ between real words (method, methods). */
function isOneSlip(typed: string, word: string): boolean {
  const grown = typed.length - word.length;
  if (Math.abs(grown) > 1) return false;
  const shorter = Math.min(typed.length, word.length);
  let start = 0;
  while (start < shorter && typed[start] === word[start]) start++;
  let end = 0;
  while (end < shorter - start && typed.at(-1 - end) === word.at(-1 - end)) end++;
  if (start < 1 || end < 2) return false;
  if (grown !== 0) return start + end === shorter;
  return (
    start + end === shorter - 2 &&
    typed[start] === word[start + 1] &&
    typed[start + 1] === word[start]
  );
}

/** The right spelling of a typed word, or null to leave it alone. */
export function correctWord(typed: string): string | null {
  const lower = typed.toLowerCase().replace('’', "'");
  const isCapitalized = typed.length > 1 && typed.slice(1) === typed.slice(1).toLowerCase();
  // Anything else with capitals is a name or an abbreviation: JVM, camelCase.
  if (typed !== typed.toLowerCase() && !isCapitalized) return null;

  let fixed = TYPOS.get(lower);
  if (!fixed && lower.length > 5 && !LONG_WORD_SET.has(lower) && !REAL_WORDS.has(lower)) {
    fixed = LONG_WORDS.find((word) => isOneSlip(lower, word));
  }
  if (!fixed) return null;
  return typed[0] === typed[0].toLowerCase() ? fixed : fixed[0].toUpperCase() + fixed.slice(1);
}

/** A finished word at the caret. Text joined to it by . / _ - or a digit is a
 *  path or a name in code, so it does not count. */
const WORD_AT_END = /(?:^|[\s("'“\[])(\p{L}[\p{L}'’]*)$/u;
const ENDS_WORD = /^[\s.,;:!?)\]"”]$/;

interface Correction {
  from: number;
  typed: string;
  fixed: string;
}

function correctionAt(state: EditorState, kept: ReadonlySet<string>): Correction | null {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.spec.code) return null;
  if ($from.marks().some((m) => m.type.name === 'code' || m.type.name === 'link')) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
  const typed = WORD_AT_END.exec(before)?.[1];
  if (!typed || kept.has(typed.toLowerCase())) return null;
  const fixed = correctWord(typed);
  return fixed ? { from: $from.pos - typed.length, typed, fixed } : null;
}

/** Replace the word and keep its formatting. */
function replaceWord(tr: Transaction, from: number, to: number, text: string): Transaction {
  const marks = tr.doc.resolve(to).marks();
  return tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks));
}

/**
 * Fixes common typos when a word is finished with a space, Enter or
 * punctuation. Backspace or Ctrl+Z right after puts the typed word back and
 * leaves that word alone until the page is reloaded.
 */
export const Autocorrect = Extension.create<{ enabled: () => boolean }>({
  name: 'autocorrect',

  addOptions() {
    return { enabled: () => false };
  },

  addProseMirrorPlugins() {
    const { enabled } = this.options;
    /** Last correction, until anything else happens in the editor. */
    let last: (Correction & { doc: EditorState['doc']; caret: number }) | null = null;

    const correct = (view: EditorView, after: string): boolean => {
      last = null;
      if (!enabled() || view.composing) return false;
      const found = correctionAt(view.state, keptWords);
      if (!found) return false;
      const tr = closeHistory(view.state.tr);
      replaceWord(tr, found.from, found.from + found.typed.length, found.fixed);
      if (after) tr.insertText(after);
      view.dispatch(tr.scrollIntoView());
      last = { ...found, doc: view.state.doc, caret: view.state.selection.from };
      return true;
    };

    const putBack = (view: EditorView): boolean => {
      const { doc, selection, tr } = view.state;
      if (!last || last.doc !== doc || !selection.empty || selection.from !== last.caret) return false;
      keptWords.add(last.typed.toLowerCase());
      const end = last.from + last.fixed.length;
      const tail = last.caret - end;
      replaceWord(closeHistory(tr), last.from, end, last.typed);
      tr.setSelection(TextSelection.create(tr.doc, last.from + last.typed.length + tail));
      last = null;
      view.dispatch(tr);
      return true;
    };

    return [
      new Plugin({
        props: {
          handleTextInput: (view, _from, _to, text) => ENDS_WORD.test(text) && correct(view, text),
          handleKeyDown: (view, event) => {
            if (event.key === 'Enter') {
              correct(view, '');
              last = null;
              return false;
            }
            const undo =
              event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey) && !event.shiftKey;
            return (undo || event.key === 'Backspace') && putBack(view);
          },
        },
      }),
    ];
  },
});

/** Words the user put back after a correction. */
const keptWords = new Set<string>();
