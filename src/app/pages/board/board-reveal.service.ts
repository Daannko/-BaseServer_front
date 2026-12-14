import { Injectable } from '@angular/core';
import type { Editor } from '@tiptap/core';
import { BoardItem } from './board-item/board-item.data';
import {
  changeMarks,
  changeMarksInEditor,
  onNewIds,
  onReveals,
  Reveal,
  revealKey,
  revealsIn,
  revealText,
} from './board-item/reveal-mark';
import { BoardMainService } from './board-main.service';
import { NoteRenderService } from './board-note/note-render.service';

/** Choosing the elements one text controls. */
interface Picking {
  note: BoardItem;
  label: string;
  picked: BoardItem[];
  /** Set when changing an existing link. */
  key?: string;
  /** Set for a new link: the selected text. */
  range?: { from: number; to: number };
}

interface Rect { x: number; y: number; width: number; height: number }

interface Preview {
  id: string;
  items: Set<BoardItem>;
  /** From the edge of the text's note to each element, in board coordinates. */
  lines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  /** Where to look for elements outside the window, in window coordinates. */
  arrows: Array<{ x: number; y: number; angle: number }>;
}

/**
 * Text that shows and hides other board elements: hovering previews them, a
 * click switches them. Which elements are hidden is stored in the text's mark
 * (see reveal-mark.ts), so it saves with the note.
 *
 * Sets `hidden` and `concealed` on the board's items in sync().
 */
@Injectable({ providedIn: 'root' })
export class BoardRevealService {
  /** "Show hidden items": they appear see-through and can be edited. */
  showAll = false;
  picking: Picking | null = null;
  preview: Preview | null = null;
  hiddenCount = 0;

  /** Open note editors by item id; the editor owns the content of its note. */
  readonly editors = new Map<string, Editor>();

  private readonly cache = new WeakMap<object, Reveal[]>();
  /** Text clicked just now: no preview until the mouse leaves it. */
  private mutedId: string | null = null;

  constructor(
    private main: BoardMainService,
    private noteRender: NoteRenderService,
  ) {
    // Going to an element (link, search) must not end at an empty spot.
    this.main.beforeMoveTo = (item) => this.show(item);
  }

  private get items(): BoardItem[] {
    return [...this.main.sections, ...this.main.notes, ...this.main.images, ...this.main.drawings];
  }

  private reveals(note: BoardItem): Reveal[] {
    let found = this.cache.get(note.content);
    if (!found) this.cache.set(note.content, (found = revealsIn(note.content)));
    return found;
  }

  /** Work out what is hidden. Runs once per change detection, before the
   *  elements render; the notes' links are cached by content. */
  sync(): void {
    const hidden = new Set<string>();
    for (const note of this.main.notes) {
      for (const reveal of this.reveals(note)) reveal.hidden.forEach((id) => hidden.add(id));
    }
    const visible = this.showAll || !!this.picking;
    let count = 0;
    for (const item of this.items) {
      item.hidden =
        hidden.size > 0 && (hidden.has(item.id) || (!!item.serverId && hidden.has(item.serverId)));
      item.concealed = item.hidden && !visible && !this.preview?.items.has(item);
      if (item.hidden) count++;
    }
    this.hiddenCount = count;
  }

  reset(): void {
    this.showAll = false;
    this.picking = null;
    this.preview = null;
    this.mutedId = null;
  }

  // ── Showing and hiding ─────────────────────────────────────────────────────

  private resolve(list: string[]): BoardItem[] {
    return list.flatMap((id) => this.main.findItemById(id) ?? []);
  }

  /** The items plus everything inside the sections among them, without the note
   *  that holds the text: it has to stay clickable. */
  private withContents(items: BoardItem[], note: BoardItem): BoardItem[] {
    const all = new Set(items);
    for (const section of items) {
      if (!this.isSection(section)) continue;
      for (const item of this.items) if (isInside(item, section)) all.add(item);
    }
    all.delete(note);
    return [...all];
  }

  private isSection(item: BoardItem): boolean {
    return this.main.sections.includes(item);
  }

  /** Elements of one text, and whether a click on it shows or hides them. */
  state(note: BoardItem, key: string): { items: BoardItem[]; targets: BoardItem[]; open: boolean } {
    this.sync();
    const reveal = this.reveals(note).find((r) => revealKey(r) === key);
    const targets = this.resolve(reveal?.targets ?? []).filter((i) => i !== note);
    const open = !targets.some((t) => t.hidden);
    const items = open
      ? this.withContents(targets, note).filter((i) => !i.hidden)
      : [...new Set([...targets, ...this.resolve(reveal?.hidden ?? [])])];
    return { items, targets, open };
  }

  /** Switch the elements of one text. False when none of them exist any more. */
  toggle(note: BoardItem, key: string): boolean {
    const { items, targets, open } = this.state(note, key);
    if (!targets.length) return false;
    this.preview = null;
    this.mutedId = previewId(note, key);
    if (open) {
      this.change(note, (r) => (revealKey(r) === key ? { ...r, hidden: items.map(idOf) } : r));
    } else {
      // Another text may have hidden the same elements; those show as well.
      const shown = new Set(this.withContents(targets, note).map(idOf));
      const direct = new Set(targets.map(idOf));
      for (const other of this.main.notes) {
        this.change(other, (r) => {
          if (other === note && revealKey(r) === key) return { ...r, hidden: [] };
          if (!r.hidden.some((id) => direct.has(id))) return r;
          return {
            ...r,
            hidden: r.hidden.filter(
              (id) => !direct.has(id) && (!shown.has(id) || r.targets.includes(id)),
            ),
          };
        });
      }
    }
    this.refresh();
    return true;
  }

  /** Show a single element, whatever hid it. */
  show(item: BoardItem): void {
    this.sync();
    if (!item.hidden) return;
    const own = new Set([item.id, item.serverId]);
    for (const note of this.main.notes) {
      this.change(note, (r) =>
        r.hidden.some((id) => own.has(id))
          ? { ...r, hidden: r.hidden.filter((id) => !own.has(id)) }
          : r,
      );
    }
    this.refresh();
  }

  remove(note: BoardItem, key: string): void {
    this.change(note, (r) => (revealKey(r) === key ? null : r));
    this.preview = null;
    this.refresh();
  }

  toggleShowAll(): void {
    this.showAll = !this.showAll;
    this.refresh();
  }

  private change(note: BoardItem, change: (reveal: Reveal) => Reveal | null): void {
    this.changeMarks(note, onReveals(change));
  }

  private changeMarks(note: BoardItem, change: Parameters<typeof changeMarks>[1]): void {
    const editor = this.editors.get(note.id);
    if (editor) changeMarksInEditor(editor, change);
    else note.content = changeMarks(note.content, change);
  }

  private refresh(): void {
    this.sync();
    this.main.bumpGeometry();
  }

  /** Elements got new ids: follow them in every note that links to them. */
  remapIds(newIds: Map<string, string>): void {
    if (!newIds.size) return;
    for (const note of this.main.notes) this.changeMarks(note, onNewIds(newIds));
  }

  // ── Choosing the elements ──────────────────────────────────────────────────

  pickForText(note: BoardItem, range: { from: number; to: number }, label: string): void {
    this.startPicking({ note, label, picked: [], range });
  }

  pickAgain(note: BoardItem, key: string): void {
    const { targets } = this.state(note, key);
    this.startPicking({ note, key, label: revealText(note.content, key), picked: targets });
  }

  private startPicking(picking: Picking): void {
    const label = picking.label.replace(/\s+/g, ' ').trim();
    this.picking = { ...picking, label: label.length > 40 ? label.slice(0, 39) + '…' : label };
    this.preview = null;
    // Puts the default bar back: the note's own tools have nothing to act on.
    this.main.onBackgroundMouseDown?.();
    this.refresh();
  }

  togglePick(item: BoardItem): void {
    const p = this.picking;
    if (!p || item === p.note) return;
    if (p.picked.includes(item)) {
      p.picked = p.picked.filter((i) => i !== item);
    } else if (!this.pickedContents.includes(item)) {
      p.picked = [...p.picked, item];
      // A section brings its contents, so they need no pick of their own.
      const contents = this.pickedContents;
      p.picked = p.picked.filter((i) => !contents.includes(i));
    }
  }

  /** Elements that come along with a picked section. */
  get pickedContents(): BoardItem[] {
    const p = this.picking;
    if (!p) return [];
    return this.items.filter(
      (i) => i !== p.note && p.picked.some((s) => s !== i && this.isSection(s) && isInside(i, s)),
    );
  }

  cancelPicking(): void {
    this.picking = null;
    this.refresh();
  }

  /** Save the choice. New elements start hidden; an empty choice removes the link. */
  confirmPicking(): void {
    const p = this.picking;
    if (!p || (!p.picked.length && !p.key)) return;
    const wasOpen = p.key !== undefined && this.state(p.note, p.key).open;
    this.picking = null;

    const reveal: Reveal = {
      targets: p.picked.map(idOf),
      hidden: wasOpen ? [] : this.withContents(p.picked, p.note).map(idOf),
    };
    if (p.key !== undefined) {
      this.change(p.note, (r) => (revealKey(r) !== p.key ? r : p.picked.length ? reveal : null));
    } else if (p.range) {
      p.note.content = this.noteRender.withMark(p.note.content, p.range, 'boardReveal', reveal);
    }
    this.refresh();
    if (!p.note.inView) this.main.centerOnItem(p.note);
  }

  // ── Hover preview ──────────────────────────────────────────────────────────

  /** The mouse is over this text, or (null) over none. Returns whether anything
   *  on screen changed. */
  hover(note: BoardItem | null, el: HTMLElement | null): boolean {
    const key = el?.getAttribute('data-board-reveal');
    if (!note || !el || !key || this.picking || this.main.drawMode) {
      this.mutedId = null;
      return this.clearPreview();
    }
    const id = previewId(note, key);
    if (id === this.mutedId || id === this.preview?.id) return false;
    this.mutedId = null;
    const { items, targets } = this.state(note, key);
    this.preview = { id, items: new Set(items), ...this.pointers(note, el, targets) };
    return true;
  }

  clearPreview(): boolean {
    if (!this.preview) return false;
    this.preview = null;
    return true;
  }

  private pointers(
    note: BoardItem,
    el: HTMLElement,
    targets: BoardItem[],
  ): Pick<Preview, 'lines' | 'arrows'> {
    const lines: Preview['lines'] = [];
    const arrows: Preview['arrows'] = [];
    const board = (this.main.boardRef?.nativeElement as HTMLElement | undefined)?.getBoundingClientRect();
    if (!board) return { lines, arrows };
    const { zoom, cameraX, cameraY } = this.main;
    const text = el.getClientRects()[0] ?? el.getBoundingClientRect();
    const start = {
      x: (text.left + text.width / 2 - board.left) / zoom + cameraX,
      y: (text.top + text.height / 2 - board.top) / zoom + cameraY,
    };
    // Keep the arrows clear of the bar at the top.
    const view: Rect = {
      x: cameraX + 28 / zoom,
      y: cameraY + 112 / zoom,
      width: (board.width - 56) / zoom,
      height: (board.height - 140) / zoom,
    };
    for (const t of targets) {
      const end = clampTo(start, t);
      // From the note's edge: across the text it would look struck through.
      const from = exitPoint(start, end, note);
      if (from) lines.push({ x1: from.x, y1: from.y, x2: end.x, y2: end.y });
      if (overlaps(t, view)) continue;
      // Where the line leaves the window.
      const at = exitPoint(clampTo(start, view), end, view) ?? clampTo(end, view);
      const x = (at.x - cameraX) * zoom + board.left;
      const y = (at.y - cameraY) * zoom + board.top;
      if (arrows.some((a) => Math.hypot(a.x - x, a.y - y) < 32)) continue;
      const angle = (Math.atan2(end.y - at.y, end.x - at.x) * 180) / Math.PI;
      arrows.push({ x, y, angle });
    }
    return { lines, arrows };
  }
}

const idOf = (item: BoardItem) => item.serverId ?? item.id;
const previewId = (note: BoardItem, key: string) => `${note.id}|${key}`;

function isInside(item: Rect, box: Rect): boolean {
  return (
    item !== box &&
    item.x >= box.x &&
    item.y >= box.y &&
    item.x + item.width <= box.x + box.width &&
    item.y + item.height <= box.y + box.height
  );
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Where the way from `a` (inside `box`) to `b` leaves it, or null if it doesn't. */
function exitPoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
  box: Rect,
): { x: number; y: number } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const tx = dx ? ((dx > 0 ? box.x + box.width : box.x) - a.x) / dx : Infinity;
  const ty = dy ? ((dy > 0 ? box.y + box.height : box.y) - a.y) / dy : Infinity;
  const t = Math.max(0, Math.min(tx, ty));
  return t < 1 ? { x: a.x + dx * t, y: a.y + dy * t } : null;
}

/** The point of `box` closest to `p`. */
function clampTo(p: { x: number; y: number }, box: Rect): { x: number; y: number } {
  return {
    x: Math.min(Math.max(p.x, box.x), box.x + box.width),
    y: Math.min(Math.max(p.y, box.y), box.y + box.height),
  };
}
