import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, signal } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { SecureStorageService } from '../../../service/secure-storage.service';
import { EditorPrefsService } from '../board-editor-prefs.service';
import { BoardMainService } from '../board-main.service';
import { BoardNote } from '../board-note/board-note.data';
import { NoteRenderService } from '../board-note/note-render.service';
import { BOARD_ASK_PREFIX } from '../board-persistence.service';
import { Anchor, AskContext, AskReply, AskSession, SavedAsk, sourceOf } from './ask-session';

/** Ask AI about note text: the questions of the open board, each with a window
 *  of its own. They stay until the user has dealt with them, also when the
 *  browser is closed in between. */
@Injectable({ providedIn: 'root' })
export class BoardAskService {
  private readonly sessions = signal<AskSession[]>([]);
  readonly shown = computed(() => this.sessions().filter((s) => !s.hidden()));
  readonly hidden = computed(() => this.sessions().filter((s) => s.hidden()));

  private readonly context: AskContext;
  private boardId: string | null = null;
  /** The board whose saved questions are being read. */
  private entering: string | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private layers = 0;

  constructor(
    http: HttpClient,
    render: NoteRenderService,
    prefs: EditorPrefsService,
    private main: BoardMainService,
    private storage: SecureStorageService,
  ) {
    this.context = {
      render,
      prefs,
      ask: (request) => http.post<AskReply>(`${environment.apiUrl}/ai/notes/ask`, request),
      findNote: (id) => this.findNote(id),
    };
    effect(() => {
      for (const s of this.sessions()) {
        // Everything that is saved and can change.
        s.parts(); s.preset(); s.instruction(); s.waiting(); s.error(); s.outcome(); s.hidden(); s.place();
      }
      this.saveSoon();
    });
  }

  // ── Questions ─────────────────────────────────────────────────────────────

  /** Opens a window for a question about notes, or a selection in the first one
   *  (ProseMirror selection JSON) that is at `anchor`. */
  open(notes: BoardNote[], selection: object | null = null, anchor: Anchor | null = null): void {
    const session = new AskSession(
      this.context,
      notes.map((note) => sourceOf(note, selection)),
      anchor,
    );
    // Windows nobody has asked anything in are only in the way.
    this.sessions.update((list) => [...list.filter((s) => s.isUsed()), session]);
    session.wantsFocus = true;
    this.toFront(session);
  }

  show(session: AskSession): void {
    session.wantsFocus = true;
    session.hidden.set(false);
    this.toFront(session);
  }

  /** Folds the window into a button, or closes it when nothing was asked. */
  hide(session: AskSession): void {
    if (session.isUsed()) session.hidden.set(true);
    else this.close(session);
  }

  close(session: AskSession): void {
    session.cancel();
    this.sessions.update((list) => list.filter((s) => s !== session));
  }

  toFront(session: AskSession): void {
    if (session.layer() !== this.layers) session.layer.set(++this.layers);
  }

  /** The note as it is now, undefined when it is not on the open board. */
  findNote(id: string): BoardNote | undefined {
    const item = this.main.findItemById(id);
    return item instanceof BoardNote ? item : undefined;
  }

  // ── Keeping them ──────────────────────────────────────────────────────────

  /** Brings back the questions of a board, once its notes are there. */
  async enterBoard(boardId: string): Promise<void> {
    this.leaveBoard();
    this.entering = boardId;
    await this.writes;
    const saved = await this.storage.getJson<SavedAsk[]>(BOARD_ASK_PREFIX + boardId);
    // Another board was opened while this one was read.
    if (this.entering !== boardId) return;
    this.entering = null;
    this.boardId = boardId;
    const back = (Array.isArray(saved) ? saved : []).flatMap((s) => {
      try {
        const session = AskSession.restore(this.context, s);
        return session.parts().length ? session : [];
      } catch (e) {
        console.warn('A saved question could not be read', e);
        return [];
      }
    });
    for (const session of back) session.layer.set(++this.layers);
    this.sessions.update((list) => [...back, ...list]);
  }

  /** Puts the windows away with their board. What was saved stays. */
  leaveBoard(): void {
    if (this.saveTimer) this.saveNow();
    this.boardId = null;
    this.entering = null;
    for (const session of this.sessions()) session.cancel();
    this.sessions.set([]);
  }

  /** Call when something the windows depend on changed, such as note ids. */
  saveSoon(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = this.boardId ? setTimeout(() => this.saveNow(), 250) : undefined;
  }

  saveNow(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!this.boardId) return;
    const key = BOARD_ASK_PREFIX + this.boardId;
    const used = this.sessions().filter((s) => s.isUsed()).map((s) => s.save());
    // One after another: a slow write must not bring back what was closed since.
    // Fails when the storage is full; the windows then last until a reload.
    this.writes = this.writes.then(async () => {
      if (used.length) await this.storage.setJson(key, used);
      else this.storage.remove(key);
    });
  }
}
