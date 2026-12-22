import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { JSONContent } from '@tiptap/core';
import { docToPlainText } from '../../../helpers/rich-text.util';
import { SnackBarService } from '../../../service/snackbar.service';
import { BoardHistoryService } from '../board-history.service';
import { BoardMainService } from '../board-main.service';
import type { BoardNote } from '../board-note/board-note.data';
import { NoteRenderService } from '../board-note/note-render.service';
import type { AskSession, Fix } from './ask-session';
import { BoardAskService } from './board-ask.service';
import { EDGE, keepOthersVisible, placeBeside } from './place-window';
import type { Preset } from './presets';

/** Height of the bar at the top of the page. */
const TOP_BAR = 64;
/** What has to stay on screen of a window, to be able to drag it back. */
const GRIP = 90;

/** One question to the AI. The window lies next to the text it is about, over
 *  the board, which stays usable, until the user has dealt with it. */
@Component({
  selector: 'app-ask-window',
  standalone: true,
  imports: [],
  templateUrl: './ask-window.component.html',
  styleUrl: './ask-window.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AskWindowComponent implements AfterViewInit, OnDestroy {
  readonly session = input.required<AskSession>();
  readonly rightOffset = input(0);

  private readonly window = viewChild.required<ElementRef<HTMLElement>>('window');
  private readonly input = viewChild<ElementRef<HTMLTextAreaElement>>('input');

  readonly service = inject(BoardAskService);
  readonly at = computed(() => this.session().place() ?? this.beside());
  readonly width = signal(0);
  /** Ready-made questions are folded away while there is a reply to read. */
  readonly presetsOpen = signal(false);
  readonly placeholder = computed(() => {
    if (this.session().preset()) return 'Anything to add? You can leave this empty';
    return this.session().outcome()
      ? 'Ask for something else, or a change to this'
      : 'Or write what should change, or what you want to know';
  });

  /** Next to the text the question is about. */
  private readonly beside = signal({ x: 0, y: 0 });
  /** Where the top of that text was. */
  private wantedTop = 0;
  private resizes?: ResizeObserver;

  constructor(
    private render: NoteRenderService,
    private boardHistory: BoardHistoryService,
    private main: BoardMainService,
    private snackBar: SnackBarService,
    private zone: NgZone,
  ) {
    effect(() => {
      this.session().layer();
      untracked(() => {
        if (!this.session().wantsFocus) return;
        this.session().wantsFocus = false;
        setTimeout(() => this.input()?.nativeElement.focus({ preventScroll: true }));
      });
    });
  }

  ngAfterViewInit(): void {
    // After this round of rendering, which has read the position already.
    queueMicrotask(() => this.zone.run(() => this.placeByNote()));
    this.resizes = new ResizeObserver(() => this.zone.run(() => this.fit()));
    this.resizes.observe(this.window().nativeElement);
    document.addEventListener('pointerdown', this.onPress, true);
  }

  ngOnDestroy(): void {
    this.resizes?.disconnect();
    document.removeEventListener('pointerdown', this.onPress, true);
  }

  /** The board keeps the focus where it was when it is clicked. Its shortcuts
   *  have to work again then, instead of going to the field in here. */
  private onPress = (event: PointerEvent) => {
    const window = this.window().nativeElement;
    const focused = document.activeElement;
    if (window.contains(focused) && !window.contains(event.target as Node)) {
      (focused as HTMLElement).blur();
    }
  };

  // ── Position ──────────────────────────────────────────────────────────────

  private placeByNote(): void {
    const session = this.session();
    const { clientWidth } = document.documentElement;
    const boxes = session.parts().flatMap((part) => {
      const note = this.service.findNote(part.from.noteId);
      if (!note) return [];
      const start = this.main.toScreen(note.x, note.y);
      const end = this.main.toScreen(note.x + note.width, note.y + note.height);
      return { note, left: start.x, top: start.y, right: end.x };
    });
    const span = boxes.length
      ? { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)) }
      : null;
    let top = boxes.length ? Math.min(...boxes.map((b) => b.top)) : 0;
    let text = null;
    if (session.anchor && boxes.length) {
      const { note } = boxes[0];
      const { left, right } = session.anchor;
      const corner = this.main.toScreen(note.x + left, note.y + session.anchor.top);
      text = { left: corner.x, right: this.main.toScreen(note.x + right, note.y).x };
      top = corner.y;
    }

    const free = { left: this.main.screenLeft, right: clientWidth - this.rightOffset() };
    const { x, width } = placeBeside(span, text, free);
    const others = this.service.shown().filter((s) => s !== session);
    this.wantedTop = top;
    this.width.set(width);
    this.beside.set({
      x: keepOthersVisible(x, width, others.flatMap((s) => (s.place() ?? s.at)?.x ?? []), free),
      y: 0,
    });
    this.fit();
  }

  /** Keeps the window on the screen when it or the screen changes its size. */
  @HostListener('window:resize')
  fit(): void {
    const { clientWidth, clientHeight } = document.documentElement;
    const { offsetWidth, offsetHeight } = this.window().nativeElement;
    const place = this.session().place();
    if (place) {
      const next = this.within(place.x, place.y);
      if (next.x !== place.x || next.y !== place.y) this.session().place.set(next);
    } else {
      const lowest = clientHeight - EDGE - offsetHeight;
      this.beside.update(({ x }) => ({
        x: Math.max(EDGE, Math.min(x, clientWidth - EDGE - offsetWidth)),
        y: Math.max(TOP_BAR + EDGE, Math.min(this.wantedTop, lowest)),
      }));
    }
    this.session().at = { x: this.at().x, y: place ? this.at().y : this.wantedTop };
  }

  private within(x: number, y: number): { x: number; y: number } {
    const { clientWidth, clientHeight } = document.documentElement;
    return {
      x: Math.min(Math.max(x, GRIP - this.window().nativeElement.offsetWidth), clientWidth - GRIP),
      y: Math.min(Math.max(y, 0), clientHeight - 50),
    };
  }

  startDrag(event: PointerEvent): void {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    const bar = event.currentTarget as HTMLElement;
    const from = this.at();
    const [startX, startY] = [event.clientX, event.clientY];
    bar.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) =>
      this.session().place.set(this.within(from.x + e.clientX - startX, from.y + e.clientY - startY));
    const stop = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', stop);
      bar.removeEventListener('pointercancel', stop);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  }

  // ── Asking ────────────────────────────────────────────────────────────────

  onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.service.hide(this.session());
    }
    // Keys in here are not for the board, except saving, and undo outside of the field.
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const isTyping = event.target === this.input()?.nativeElement;
    if (mod && (key === 's' || (!isTyping && (key === 'z' || key === 'y')))) return;
    event.stopPropagation();
  }

  /** Chooses a ready-made question, or takes the choice back. Enter sends it. */
  choose(preset: Preset): void {
    this.session().preset.update((p) => (p === preset ? null : preset));
    this.input()?.nativeElement.focus({ preventScroll: true });
  }

  onInputKey(event: KeyboardEvent, session: AskSession): void {
    // Enter also confirms a suggestion of an input method; that one is not ours.
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    this.send(session);
  }

  send(session: AskSession): void {
    this.main.finishEditing();
    this.presetsOpen.set(false);
    session.send();
  }

  // ── Using a reply ─────────────────────────────────────────────────────────

  /** Puts suggested changes into their notes, as one undo step. */
  replace(session: AskSession, fixes: Fix[]): void {
    this.main.finishEditing();
    const changes: Array<{ note: BoardNote; content: JSONContent }> = [];
    const done: Fix[] = [];
    for (const noteId of new Set(fixes.map((f) => f.part.from.noteId))) {
      const ofNote = fixes.filter((f) => f.part.from.noteId === noteId);
      const note = this.service.findNote(noteId);
      if (!note) {
        session.refuse(ofNote, 'This note is not on the board any more. You can copy the change.');
        continue;
      }
      const { content, failed } = session.applyTo(note.content, ofNote);
      session.refuse(
        failed,
        'This text was edited since, so the change no longer fits. Copy it, or ask again.',
      );
      const fits = ofNote.filter((f) => !failed.includes(f));
      if (fits.length) changes.push({ note, content });
      done.push(...fits);
    }
    this.apply(changes);
    this.settle(session, done, 'replaced');
  }

  discard(session: AskSession, fix: Fix): void {
    this.settle(session, [fix], 'discarded');
  }

  copyFix(session: AskSession, fix: Fix): void {
    if (this.copy(session, fix.copy)) this.settle(session, [fix], 'copied');
  }

  copyAnswer(session: AskSession, answer: JSONContent): void {
    if (this.copy(session, answer)) this.service.close(session);
  }

  /** Adds an answer under the text it is about. */
  insertBelow(session: AskSession, answer: JSONContent): void {
    this.main.finishEditing();
    const [part] = session.parts();
    const note = this.service.findNote(part.from.noteId);
    const content = note && session.withAnswer(part, answer);
    if (!content) {
      session.error.set("The answer can't be put there any more. Copy it instead.");
      return;
    }
    this.apply([{ note, content }]);
    this.service.close(session);
  }

  /** Shows a note on the board. */
  goTo(noteId: string): void {
    const note = this.service.findNote(noteId);
    if (note) this.main.moveToItem(note);
    else this.snackBar.info('This note is not on the board any more');
  }

  private apply(changes: Array<{ note: BoardNote; content: JSONContent }>): void {
    if (!changes.length) return;
    this.boardHistory.pushContent(
      changes.map(({ note, content }) => ({
        id: note.id,
        before: note.content as JSONContent,
        after: content,
      })),
    );
    this.main.changeText(
      changes.map((c) => c.note),
      () => changes.forEach(({ note, content }) => (note.content = content)),
    );
  }

  /** Marks changes as dealt with. The window goes away with the last one. */
  private settle(session: AskSession, done: Fix[], state: Fix['state']): void {
    if (done.length && session.settle(done, state)) this.service.close(session);
  }

  /** Copies with formatting, for this board and for other apps. Works through a
   *  copy event, as the clipboard API is missing on plain http addresses. */
  private copy(session: AskSession, doc: JSONContent): boolean {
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
    if (done) this.snackBar.info('Copied');
    else session.error.set('The browser did not allow copying. Select the text and press Ctrl+C.');
    return done;
  }
}
