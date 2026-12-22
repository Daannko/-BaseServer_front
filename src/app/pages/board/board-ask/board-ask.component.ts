import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  signal,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import type { SafeHtml } from '@angular/platform-browser';
import type { JSONContent } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import type { Subscription } from 'rxjs';
import { docToPlainText, getDoc } from '../../../helpers/rich-text.util';
import { SnackBarService } from '../../../service/snackbar.service';
import { EditorPrefsService } from '../board-editor-prefs.service';
import { BoardHistoryService } from '../board-history.service';
import { itemTitle } from '../board-item/item-title';
import { BoardMainService } from '../board-main.service';
import type { BoardNote } from '../board-note/board-note.data';
import { NoteRenderService } from '../board-note/note-render.service';
import { AskPart, AskReply, AskRequest, AskSubject, BoardAskService } from './board-ask.service';
import { DiffRow, lineDiff } from './line-diff';
import {
  EditOptions,
  EditResult,
  Target,
  insertAfter,
  lookOf,
  replacePart,
  selectedPart,
  wholeNote,
} from './note-edit';
import { fromMarkdown, toMarkdown } from './note-markdown';

/** One note the question is about. */
interface Part {
  id: string;
  note: BoardNote;
  title: string;
  /** Note content when the dialog opened, to notice changes made since. */
  source: string;
  doc: PMNode;
  target: Target;
  options: EditOptions;
}

/** A suggested change to one note. */
interface Edit {
  part: Part;
  /** Null when the new text can't stand where the old one is. */
  result: EditResult | null;
  /** The new text, for copying. */
  doc: JSONContent;
  rows: DiffRow[];
  html: SafeHtml;
  zoom: number;
  notices: string[];
  state: 'open' | 'replaced' | 'discarded';
}

type Outcome =
  | { type: 'answer'; doc: JSONContent; html: SafeHtml; zoom: number }
  | { type: 'edit'; message: string; edits: Edit[] };

/** All text of one question, in characters. Longer rewrites take the model
 *  more time than the connection stays open. */
const MAX_TEXT = 30_000;
/** Size previews are shown at, whatever size the note uses. */
const PREVIEW_PX = 15;

@Component({
  selector: 'app-board-ask',
  standalone: true,
  imports: [],
  templateUrl: './board-ask.component.html',
  styleUrl: './board-ask.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardAskComponent implements OnDestroy {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly input = viewChild<ElementRef<HTMLTextAreaElement>>('input');

  private readonly askService = inject(BoardAskService);
  readonly subject = this.askService.subject;
  readonly parts = computed(() => this.readParts(this.subject()));
  readonly instruction = signal('');
  readonly waiting = signal(false);
  readonly seconds = signal(0);
  readonly error = signal('');
  readonly outcome = signal<Outcome | null>(null);
  readonly copied = signal<object | null>(null);

  readonly title = computed(() => this.parts()[0]?.title ?? '');
  readonly isSelection = computed(() => !!this.subject()?.selection);
  readonly openEdits = computed(() => {
    const outcome = this.outcome();
    return outcome?.type === 'edit'
      ? outcome.edits.filter((e) => e.state === 'open' && e.result)
      : [];
  });
  /** What the question is about, to check it is the right text. */
  readonly excerpt = computed(() => {
    const [part, ...others] = this.parts();
    if (!part || others.length) return '';
    return part.target.focus ?? shownLines(part.target.markdown).join('\n').trim();
  });

  private history: AskRequest['history'] = [];
  private request?: Subscription;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private render: NoteRenderService,
    private prefs: EditorPrefsService,
    private boardHistory: BoardHistoryService,
    private main: BoardMainService,
    private snackBar: SnackBarService,
  ) {
    this.boardHistory.onContentKept = () =>
      this.snackBar.info('This note was edited since, so its text stays as it is');

    effect(() => {
      const dialog = this.dialog().nativeElement;
      const open = !!this.subject();
      untracked(() => {
        if (open === dialog.open) return;
        if (open) {
          dialog.showModal();
          // The field appears with the content, one render later.
          setTimeout(() => this.input()?.nativeElement.focus());
        } else {
          dialog.close();
        }
      });
    }, { allowSignalWrites: true });
  }

  ngOnDestroy(): void {
    this.close();
  }

  close(): void {
    this.cancel();
    this.history = [];
    this.instruction.set('');
    this.error.set('');
    this.outcome.set(null);
    this.askService.close();
  }

  // ── Asking ────────────────────────────────────────────────────────────────

  onInputKey(event: KeyboardEvent): void {
    // Enter also confirms a suggestion of an input method; that one is not ours.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.send();
  }

  send(): void {
    const instruction = this.instruction().trim();
    const parts = this.parts();
    if (!instruction || this.waiting() || !parts.length) return;
    if (parts.reduce((n, p) => n + p.target.markdown.length, 0) > MAX_TEXT) {
      this.error.set(
        this.isSelection()
          ? 'That is too much text for one question. Select a smaller part.'
          : 'That is too much text for one question. Select a part of the note, or fewer notes.',
      );
      return;
    }

    this.error.set('');
    this.waiting.set(true);
    this.seconds.set(0);
    this.timer = setInterval(() => this.seconds.update((s) => s + 1), 1000);
    this.request = this.askService
      .ask({ instruction, parts: parts.map(toRequestPart), history: this.history })
      .subscribe({
        next: (reply) => {
          this.cancel();
          this.outcome.set(this.readReply(reply, parts));
          this.history = [...this.history, { instruction, reply }].slice(-4);
          this.instruction.set('');
        },
        error: (e: unknown) => {
          this.cancel();
          this.error.set(errorText(e));
        },
      });
  }

  /** Stops waiting. What the dialog shows stays. */
  cancel(): void {
    this.request?.unsubscribe();
    this.request = undefined;
    clearInterval(this.timer);
    this.waiting.set(false);
  }

  private readParts(subject: AskSubject | null): Part[] {
    if (!subject) return [];
    return subject.notes.flatMap((note, i) => {
      const content = getDoc(note.content);
      const doc = PMNode.fromJSON(this.render.schema, content);
      const target = subject.selection
        ? selectedPart(doc, Selection.fromJSON(doc, subject.selection))
        : wholeNote(doc);
      if (!target) return [];
      const nested = doc.resolve(target.start).depth > 0;
      return {
        id: String(i + 1),
        note,
        title: itemTitle(content) || 'Empty note',
        source: JSON.stringify(note.content),
        doc,
        target,
        options: {
          // Inside of the note: its padding, the editor's own, and an indent.
          textWidth: Math.max(
            80,
            note.width - 34 - 2 * (note.options.padding ?? 0) - (nested ? 60 : 0),
          ),
          codeFontSize: this.prefs.codeBlockFontSize ? `${this.prefs.codeBlockFontSize}px` : null,
          codeLanguage: this.prefs.codeBlockLanguage,
        },
      };
    });
  }

  // ── The reply ─────────────────────────────────────────────────────────────

  private readReply(reply: AskReply, parts: Part[]): Outcome {
    if (reply.type === 'answer') {
      const doc: JSONContent = { type: 'doc', content: fromMarkdown(reply.message) };
      return { type: 'answer', doc, ...this.preview(doc.content!) };
    }
    const edits = reply.edits.flatMap(({ id, text }) => {
      const part = parts.find((p) => p.id === id);
      const edit = part && this.readEdit(part, text);
      if (!edit) return [];
      const same = edit.result && JSON.stringify(edit.result.doc) === JSON.stringify(part.doc.toJSON());
      return same ? [] : edit;
    });
    return { type: 'edit', message: reply.message, edits };
  }

  private readEdit(part: Part, markdown: string): Edit {
    const { doc, target, options } = part;
    const result = replacePart(this.render.schema, doc, target, markdown, options);
    const blocks = result?.blocks ?? fromMarkdown(markdown);
    const notices: string[] = [];
    if (!result) {
      notices.push("This can't be put where the selected text is, for example a table inside a table. You can copy it.");
    }
    if (result?.lostLinks.length) {
      const names = result.lostLinks.map((t) => `“${t}”`).join(', ');
      notices.push(`${names} will no longer link to, or show and hide, other items.`);
    }
    if (result?.lostMerges) notices.push('Merged table cells will be split.');
    return {
      part,
      result,
      doc: { type: 'doc', content: blocks },
      rows: lineDiff(shownLines(target.markdown), shownLines(toMarkdown(blocks))),
      ...this.preview(blocks),
      notices,
      state: 'open',
    };
  }

  private preview(blocks: JSONContent[]): { html: SafeHtml; zoom: number } {
    const size = parseFloat(lookOf(blocks)?.fontSize ?? '') || this.prefs.defaultNoteFontSize;
    return {
      html: this.render.render({ type: 'doc', content: blocks }),
      zoom: Math.min(1.2, PREVIEW_PX / size),
    };
  }

  // ── Using it ──────────────────────────────────────────────────────────────

  /** Puts suggested changes into their notes, as one undo step. */
  replace(edits: Edit[]): void {
    const ready = edits.filter((e) => e.state === 'open' && e.result);
    const stale = ready.filter((e) => !this.isCurrent(e.part));
    if (stale.length) {
      this.error.set(
        `${stale.map((e) => `“${e.part.title}”`).join(', ')} changed in the meantime. Copy the new text, or close this and ask again.`,
      );
      return;
    }
    this.apply(ready.map((e) => ({ note: e.part.note, content: e.result!.doc })));
    this.settle(ready, 'replaced');
  }

  discard(edit: Edit): void {
    this.settle([edit], 'discarded');
  }

  /** Adds an answer under the text it is about. */
  insertBelow(doc: JSONContent): void {
    const [part] = this.parts();
    if (!this.isCurrent(part)) {
      this.error.set('This note changed in the meantime. Copy the answer instead.');
      return;
    }
    const content = insertAfter(
      this.render.schema,
      part.doc,
      part.target,
      toMarkdown(doc.content ?? []),
      part.options,
    );
    if (!content) {
      this.error.set("The answer can't be put there. Copy it instead.");
      return;
    }
    this.apply([{ note: part.note, content }]);
    this.close();
  }

  private isCurrent(part: Part): boolean {
    return JSON.stringify(part.note.content) === part.source;
  }

  private apply(changes: Array<{ note: BoardNote; content: JSONContent }>): void {
    this.boardHistory.pushContent(
      changes.map(({ note, content }) => ({
        id: note.id,
        before: note.content as JSONContent,
        after: content,
      })),
    );
    for (const { note, content } of changes) note.content = content;
    this.main.notifyItemsChanged();
  }

  /** Marks changes as dealt with; the dialog closes after the last one. */
  private settle(done: Edit[], state: Edit['state']): void {
    const outcome = this.outcome();
    if (outcome?.type !== 'edit') return;
    const edits = outcome.edits.map((e) => (done.includes(e) ? { ...e, state } : e));
    if (edits.every((e) => e.state !== 'open')) this.close();
    else this.outcome.set({ ...outcome, edits });
  }

  /** Copies with formatting, for this board and for other apps. Works through a
   *  copy event, as the clipboard API is missing on plain http addresses. */
  copy(doc: JSONContent): void {
    let done = false;
    const onCopy = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      event.clipboardData?.setData('text/plain', docToPlainText(doc));
      event.clipboardData?.setData('text/html', this.render.clipboardHtml(doc));
      done = true;
    };
    document.addEventListener('copy', onCopy, true);
    document.execCommand('copy');
    document.removeEventListener('copy', onCopy, true);
    if (!done) {
      this.error.set('The browser did not allow copying. Select the text and press Ctrl+C.');
      return;
    }
    this.copied.set(doc);
    setTimeout(() => this.copied.update((d) => (d === doc ? null : d)), 1500);
  }
}

function toRequestPart({ id, title, target }: Part): AskPart {
  const { markdown, before, after, focus } = target;
  return {
    id,
    title,
    text: markdown,
    ...(before.trim() && { before }),
    ...(after.trim() && { after }),
    ...(focus && { focus }),
  };
}

/** Markdown as lines to read: without code fences, the rule under table headers
 *  and the backslashes in front of signs. */
function shownLines(markdown: string): string[] {
  if (!markdown) return [];
  let inCode = false;
  return markdown.split('\n').flatMap((line) => {
    const fence = /^\s*```+(.*)$/.exec(line);
    if (fence) {
      inCode = !inCode;
      return inCode && fence[1] ? `Code (${fence[1]}):` : [];
    }
    if (inCode) return line;
    if (/^\|(---\|)+$/.test(line)) return [];
    return line.replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/<br>/g, ' ↵ ');
  });
}

function errorText(e: unknown): string {
  const status = e instanceof HttpErrorResponse ? e.status : -1;
  switch (status) {
    case 0:
      return 'No connection to the server. Try again.';
    case 400:
    case 413:
      return 'That is too much text for one question. Select a smaller part.';
    case 429:
      return 'The daily AI limit is used up. Try again later.';
    case 502:
      return 'The answer came back incomplete. Try again, or select less text.';
    case 504:
    case 524:
      return 'The AI took too long. Try again, or select less text.';
    default:
      return 'The AI is not available right now. Try again later.';
  }
}
