import { computed, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import type { SafeHtml } from '@angular/platform-browser';
import type { JSONContent } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import type { Observable, Subscription } from 'rxjs';
import { getDoc } from '../../../helpers/rich-text.util';
import type { EditorPrefsService } from '../board-editor-prefs.service';
import { itemTitle } from '../board-item/item-title';
import type { BoardNote } from '../board-note/board-note.data';
import { styleOf } from '../board-note/note-style';
import type { NoteRenderService } from '../board-note/note-render.service';
import { placeFix, rebase } from './fixes';
import { DiffRow, lineDiff } from './line-diff';
import {
  EditOptions,
  EditResult,
  Target,
  followSelection,
  insertAfter,
  lookOf,
  replacePart,
  selectedPart,
  wholeNote,
} from './note-edit';
import { fromMarkdown, toMarkdown } from './note-markdown';
import { Preset, buildInstruction, presetById, presetsFor } from './presets';

export interface AskPart {
  id: string;
  title?: string;
  text: string;
  before?: string;
  after?: string;
  focus?: string;
}

/** `old` is the piece of the part it replaces, null for all of it. */
export interface AskEdit {
  id: string;
  old: string | null;
  text: string;
  why: string | null;
}

export interface AskReply {
  type: 'answer' | 'edit';
  message: string;
  edits: AskEdit[];
}

export interface AskRequest {
  instruction: string;
  parts: AskPart[];
  history: Array<{ instruction: string; reply: AskReply }>;
}

/** A note, or a selection in it, as it was when the model got it. */
export interface PartSource {
  /** Finds the note on the board, also after the board was loaded again. */
  noteId: string;
  content: JSONContent;
  width: number;
  padding: number;
  /** ProseMirror selection JSON, null for the whole note. */
  selection: object | null;
}

/** Where the selected text was, in board units from the corner of its note. */
export interface Anchor {
  top: number;
  left: number;
  right: number;
}

/** All of a session that has to survive closing the browser. */
export interface SavedAsk {
  parts: PartSource[];
  anchor: Anchor | null;
  preset: string | null;
  instruction: string;
  question: string;
  waiting: boolean;
  error: string;
  history: AskRequest['history'];
  /** The last entry of the history is what the window shows. */
  hasReply: boolean;
  states: Fix['state'][];
  hidden: boolean;
  place: { x: number; y: number } | null;
}

/** One note a question is about. */
export interface Part {
  id: string;
  from: PartSource;
  title: string;
  /** Note content the model got, to notice changes made since. */
  source: string;
  doc: PMNode;
  selection: Selection | null;
  target: Target;
  options: EditOptions;
}

/** A suggested change to one note. */
export interface Fix {
  part: Part;
  why: string | null;
  /** Null when the new text has no place in the note. */
  result: EditResult | null;
  /** The new text, for copying. */
  copy: JSONContent;
  rows: DiffRow[];
  /** What it will look like, null when the changed lines tell it all (code). */
  look: Look | null;
  notices: string[];
  state: 'open' | 'replaced' | 'copied' | 'discarded';
}

export interface Look {
  html: SafeHtml;
  zoom: number;
  /** Size of text without one of its own. */
  size: number;
}

export type Outcome =
  | { type: 'answer'; doc: JSONContent; look: Look }
  | { type: 'edit'; message: string; groups: Array<{ part: Part; fixes: Fix[] }> };

/** What a session needs from the board. */
export interface AskContext {
  render: NoteRenderService;
  prefs: EditorPrefsService;
  ask: (request: AskRequest) => Observable<AskReply>;
  /** The note as it is now, undefined when it is not on the open board. */
  findNote: (id: string) => BoardNote | undefined;
}

/** All text of one question, in characters. Longer rewrites take the model
 *  more time than the connection stays open. */
const MAX_TEXT = 30_000;
/** Size previews are shown at, whatever size the note uses. */
const PREVIEW_PX = 15;

/** One question about notes, with its follow-ups. */
export class AskSession {
  /** What the shown reply is about, or the next question before there is one. */
  readonly parts = signal<Part[]>([]);
  readonly anchor: Anchor | null;
  readonly instruction = signal('');
  readonly preset = signal<Preset | null>(null);
  /** The question the shown reply answers, in short. */
  readonly question = signal('');
  /** The window is folded into a button. */
  readonly hidden = signal(false);
  /** Where the user dragged the window, null while it stands by its note. */
  readonly place = signal<{ x: number; y: number } | null>(null);
  /** Windows used last lie on top. */
  readonly layer = signal(0);
  /** Where the window is, for others to keep clear of. */
  at: { x: number; y: number } | null = null;
  /** Just opened by the user, who will want to type. */
  wantsFocus = false;
  readonly waiting = signal(false);
  readonly seconds = signal(0);
  readonly error = signal('');
  readonly outcome = signal<Outcome | null>(null);

  readonly fixes = computed(() => {
    const outcome = this.outcome();
    return outcome?.type === 'edit' ? outcome.groups.flatMap((g) => g.fixes) : [];
  });
  readonly openFixes = computed(() => this.fixes().filter((f) => f.state === 'open' && f.result));
  /** What is still to be decided, by note. */
  readonly openGroups = computed(() => {
    const outcome = this.outcome();
    if (outcome?.type !== 'edit') return [];
    return outcome.groups
      .map((g) => ({ ...g, fixes: g.fixes.filter((f) => f.state === 'open') }))
      .filter((g) => g.fixes.length);
  });
  readonly presets = computed(() => presetsFor(this.parts().flatMap((p) => p.target.blocks)));
  readonly canSend = computed(() => !this.waiting() && !!(this.preset() || this.instruction().trim()));
  readonly title = computed(() => this.parts()[0]?.title ?? '');
  readonly isSelection: boolean;
  /** Something would be lost by throwing it away. */
  readonly isUsed = computed(
    () => this.waiting() || !!this.outcome() || !!this.preset() || !!this.instruction().trim(),
  );
  /** Short text for the button that brings a hidden window back. */
  readonly status = computed(() => {
    if (this.waiting()) return `Asking AI, ${this.seconds()} s`;
    if (this.error()) return 'AI could not answer';
    const outcome = this.outcome();
    if (!outcome) return 'Question not sent';
    if (outcome.type === 'answer') return 'AI answered';
    const open = this.openFixes().length;
    if (open) return `AI suggests ${open} ${open === 1 ? 'change' : 'changes'}`;
    return 'AI answered';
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
    private context: AskContext,
    sources: PartSource[],
    anchor: Anchor | null = null,
  ) {
    this.isSelection = sources.some((s) => s.selection);
    this.anchor = anchor;
    this.parts.set(sources.flatMap((source, i) => this.readPart(String(i + 1), source) ?? []));
  }

  /** The session as it was when it was saved. A question that was still waiting
   *  for its reply is asked again. */
  static restore(context: AskContext, saved: SavedAsk): AskSession {
    const session = new AskSession(context, saved.parts, saved.anchor);
    session.preset.set(presetById(saved.preset));
    session.instruction.set(saved.instruction);
    session.question.set(saved.question);
    session.error.set(saved.error);
    session.history = saved.history;
    session.hidden.set(saved.hidden);
    session.place.set(saved.place);
    if (saved.hasReply) {
      session.outcome.set(session.readReply(saved.history[saved.history.length - 1].reply, session.parts()));
      let i = 0;
      session.updateFixes((fix) => ({ ...fix, state: saved.states[i++] ?? 'open' }));
    }
    if (saved.waiting) session.send(false);
    return session;
  }

  save(): SavedAsk {
    return {
      // An id given by the server is the one the note has after a reload.
      parts: this.parts().map(({ from }) => ({
        ...from,
        noteId: this.context.findNote(from.noteId)?.serverId ?? from.noteId,
      })),
      anchor: this.anchor,
      preset: this.preset()?.id ?? null,
      instruction: this.instruction(),
      question: this.question(),
      waiting: this.waiting(),
      error: this.error(),
      history: this.history,
      hasReply: !!this.outcome(),
      states: this.fixes().map((f) => f.state),
      hidden: this.hidden(),
      place: this.place(),
    };
  }

  /** Asks the chosen or typed question. `fresh` reads the notes again, which may
   *  have been edited since the last one. */
  send(fresh = true): void {
    if (!this.canSend()) return;
    const [preset, typed] = [this.preset(), this.instruction().trim()];
    const instruction = buildInstruction(preset, typed);
    const parts = fresh ? this.parts().map((part) => this.upToDate(part) ?? part) : this.parts();
    if (!parts.length) return;
    if (parts.reduce((n, p) => n + p.target.markdown.length, 0) > MAX_TEXT) {
      this.error.set(
        this.isSelection
          ? 'That is too much text for one question. Select a smaller part.'
          : 'That is too much text for one question. Select a part of the note, or fewer notes.',
      );
      return;
    }

    this.error.set('');
    this.waiting.set(true);
    this.seconds.set(0);
    this.timer = setInterval(() => this.seconds.update((s) => s + 1), 1000);
    this.request = this.context
      .ask({ instruction, parts: parts.map(toRequestPart), history: this.history })
      .subscribe({
        next: (reply) => {
          this.cancel();
          this.parts.set(parts);
          this.history = [...this.history, { instruction, reply }].slice(-4);
          this.outcome.set(this.readReply(reply, parts));
          this.question.set([preset?.label, typed].filter(Boolean).join(': '));
          // Unless the next question is already being written.
          this.instruction.update((text) => (text.trim() === typed ? '' : text));
          this.preset.update((p) => (p === preset ? null : p));
        },
        error: (e: unknown) => {
          this.cancel();
          this.error.set(errorText(e));
        },
      });
  }

  /** Stops waiting. What was there before stays. */
  cancel(): void {
    this.request?.unsubscribe();
    this.request = undefined;
    clearInterval(this.timer);
    this.waiting.set(false);
  }

  /** Note content with the fixes in it, one after another. Those whose text was
   *  edited in the meantime are left out and returned. */
  applyTo(content: unknown, fixes: Fix[]): { content: JSONContent; failed: Fix[] } {
    const failed: Fix[] = [];
    let now = content as JSONContent;
    for (const fix of fixes) {
      const next = this.applyOne(now, fix);
      if (next) now = next;
      else failed.push(fix);
    }
    return { content: now, failed };
  }

  private applyOne(content: JSONContent, { part, result }: Fix): JSONContent | null {
    if (!result) return null;
    if (JSON.stringify(content) === part.source) return result.doc;
    const { schema } = this.context.render;
    const doc = PMNode.fromJSON(schema, getDoc(content));
    const lines = rebase(
      linesOf(part.doc.toJSON()),
      linesOf(result.doc),
      linesOf(doc.toJSON()),
    );
    return lines && (replacePart(schema, doc, wholeNote(doc), lines.join('\n'), part.options)?.doc ?? null);
  }

  /** The note with an answer under the text it is about, null when that text
   *  can't be found any more. */
  withAnswer(part: Part, answer: JSONContent): JSONContent | null {
    const now = this.upToDate(part);
    return (
      now &&
      insertAfter(
        this.context.render.schema,
        now.doc,
        now.target,
        toMarkdown(answer.content ?? []),
        now.options,
      )
    );
  }

  /** Marks fixes as dealt with. True when none is left. */
  settle(done: Fix[], state: Fix['state']): boolean {
    this.updateFixes((fix) => (done.includes(fix) ? { ...fix, state } : fix));
    return this.fixes().every((f) => f.state !== 'open');
  }

  /** Says why fixes could not be put in. */
  refuse(failed: Fix[], reason: string): void {
    this.updateFixes((fix) =>
      failed.includes(fix) && !fix.notices.includes(reason)
        ? { ...fix, notices: [...fix.notices, reason] }
        : fix,
    );
  }

  private updateFixes(change: (fix: Fix) => Fix): void {
    this.outcome.update((outcome) =>
      outcome?.type === 'edit'
        ? { ...outcome, groups: outcome.groups.map((g) => ({ ...g, fixes: g.fixes.map(change) })) }
        : outcome,
    );
  }

  // ── Reading notes ─────────────────────────────────────────────────────────

  private docOf(content: JSONContent): PMNode {
    return PMNode.fromJSON(this.context.render.schema, getDoc(content));
  }

  private readPart(id: string, from: PartSource): Part | null {
    const doc = this.docOf(from.content);
    const selection = from.selection && Selection.fromJSON(doc, from.selection);
    const target = selection ? selectedPart(doc, selection) : wholeNote(doc);
    if (!target) return null;
    const { prefs } = this.context;
    const nested = doc.resolve(target.start).depth > 0;
    return {
      id,
      from,
      title: itemTitle(getDoc(from.content)) || 'Empty note',
      source: JSON.stringify(from.content),
      doc,
      selection,
      target,
      options: {
        // Inside of the note: its padding, the editor's own, and an indent.
        textWidth: Math.max(80, from.width - 34 - 2 * from.padding - (nested ? 60 : 0)),
        codeFontSize: prefs.codeBlockFontSize ? `${prefs.codeBlockFontSize}px` : null,
        codeLanguage: prefs.codeBlockLanguage,
      },
    };
  }

  /** The part read again from the note as it is now. Null when the note is gone
   *  or the selected text can't be told from what was typed around it. */
  private upToDate(part: Part): Part | null {
    const note = this.context.findNote(part.from.noteId);
    if (!note) return null;
    if (JSON.stringify(note.content) === part.source) return part;
    const selection =
      part.selection && followSelection(part.doc, this.docOf(note.content), part.selection);
    if (part.selection && !selection) return null;
    return this.readPart(part.id, sourceOf(note, selection && selection.toJSON()));
  }

  // ── Reading the reply ─────────────────────────────────────────────────────

  private readReply(reply: AskReply, parts: Part[]): Outcome {
    if (reply.type === 'answer') {
      const doc: JSONContent = { type: 'doc', content: fromMarkdown(reply.message) };
      return { type: 'answer', doc, look: this.look(doc.content!, parts[0]) };
    }
    const groups = parts.map((part) => {
      const seen = new Map<string, number>();
      const fixes = reply.edits.flatMap((edit) => {
        if (edit.id !== part.id) return [];
        const key = edit.old ?? '';
        const nth = seen.get(key) ?? 0;
        seen.set(key, nth + 1);
        return this.readFix(part, edit, nth) ?? [];
      });
      return { part, fixes };
    });
    return { type: 'edit', message: reply.message, groups: groups.filter((g) => g.fixes.length) };
  }

  /** Null when the change changes nothing. */
  private readFix(part: Part, { old, text, why }: AskEdit, nth: number): Fix | null {
    const { doc, target, options } = part;
    const notices: string[] = [];
    const placed = old ? placeFix(target.markdown, old, text, nth) : { text, unsure: false };
    if (!placed) {
      const blocks = this.snippet(part, text);
      return {
        part,
        why,
        result: null,
        copy: { type: 'doc', content: blocks },
        rows: lineDiff(shownLines(old!), shownLines(text)),
        look: null,
        notices: ['The text this is about was not found in the note. You can copy it.'],
        state: 'open',
      };
    }

    const result = replacePart(this.context.render.schema, doc, target, placed.text, options);
    if (result && JSON.stringify(result.doc) === JSON.stringify(doc.toJSON())) return null;
    if (!result) {
      notices.push("This can't be put where the selected text is, for example a table inside a table. You can copy it.");
    }
    if (placed.unsure) notices.push('This text is in the note more than once. Check that it is the right place.');
    if (result?.lostLinks.length) {
      const names = result.lostLinks.map((t) => `“${t}”`).join(', ');
      notices.push(`${names} will no longer link to, or show and hide, other items.`);
    }
    if (result?.lostMerges) notices.push('Merged table cells will be split.');

    const blocks = result?.blocks ?? fromMarkdown(placed.text);
    const had = new Set(target.blocks.map((b) => JSON.stringify(b)));
    const changed = old ? blocks.filter((b) => !had.has(JSON.stringify(b))) : blocks;
    const onlyCode = changed.every((b) => b.type === 'codeBlock');
    return {
      part,
      why,
      result,
      copy: { type: 'doc', content: old && onlyCode ? this.snippet(part, text) : changed },
      rows: lineDiff(shownLines(target.markdown), shownLines(toMarkdown(blocks))),
      look: old && onlyCode ? null : this.look(changed, part),
      notices,
      state: 'open',
    };
  }

  /** The new lines alone. Lines of a code block come without its fence. */
  private snippet(part: Part, text: string): JSONContent[] {
    const code = part.target.blocks.find((b) => b.type === 'codeBlock');
    if (!code || !part.target.blocks.every((b) => b === code) || /^\s*```/.test(text)) {
      return fromMarkdown(text);
    }
    return [{ ...code, content: text ? [{ type: 'text', text }] : [] }];
  }

  private look(blocks: JSONContent[], part: Part): Look {
    const { render, prefs } = this.context;
    const size = styleOf(part.from.content)?.text.size ?? prefs.oldNoteFontSize;
    return {
      size,
      html: render.render({ type: 'doc', content: blocks }),
      zoom: Math.min(1.2, PREVIEW_PX / (parseFloat(lookOf(blocks)?.fontSize ?? '') || size)),
    };
  }
}

export function sourceOf(note: BoardNote, selection: object | null): PartSource {
  return {
    noteId: note.id,
    content: note.content,
    width: note.width,
    padding: note.options.padding ?? 0,
    selection,
  };
}

function linesOf(doc: JSONContent): string[] {
  return toMarkdown(doc.content ?? []).split('\n');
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
