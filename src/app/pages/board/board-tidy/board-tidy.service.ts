import { Injectable, SecurityContext } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { BoardDrawing } from '../board-draw.data';
import { EditorPrefsService } from '../board-editor-prefs.service';
import { BoardHistoryService } from '../board-history.service';
import { BoardImage } from '../board-image/board-image.data';
import { BoardItem } from '../board-item/board-item.data';
import { coveredBy, sectionOf } from '../board-item/containment';
import { itemTitle } from '../board-item/item-title';
import { BoardMainService } from '../board-main.service';
import { BoardNote } from '../board-note/board-note.data';
import { NoteRenderService } from '../board-note/note-render.service';
import { styleOf, styleVars } from '../board-note/note-style';
import {
  layoutSection,
  PADDING,
  movedWith,
  pushApart,
  Rect,
  TidyItem,
  TidySection,
  TidyStyle,
} from './tidy-layout';

/** A section the user can tidy. The whole board is one when it has none. */
export interface TidyChoice {
  id: string;
  name: string;
  /** Position in the board's list of sections, for its colour. */
  index: number;
  chosen: boolean;
  /** Rows it got, null in other styles. */
  rows: number | null;
  /** Most rows it can have. */
  maxRows: number;
  /** The user picked the number. */
  byHand: boolean;
}

/** An item as it was before, to put it back as if nothing had happened. */
type Saved = Rect & Pick<BoardItem, 'positionUpdated' | 'sizeUpdated' | 'syncState'>;

/** Id of the whole board as a section. */
const WHOLE_BOARD = '';
/** Narrowest and widest column, in board pixels. */
const MIN_COLUMN = 420;
const MAX_COLUMN = 1100;
/** Between sections standing next to each other. */
const SECTION_GAP = 60;
/** A picture or drawing lying on a note by this much belongs to that note. */
const ATTACHED = 0.6;
const GLIDE_MS = 350;
/** Space between notes in the even spacing style: steps and limits. */
export const GAP_STEP = 20;
export const MIN_GAP = 0;
export const MAX_GAP = 400;
const GAP_KEY = 'board.tidy.gap';

/**
 * Tidy up: the board shows the result straight away, Keep or Cancel decides.
 * Nothing is saved while it is open (BoardComponent checks `active`).
 */
@Injectable({ providedIn: 'root' })
export class BoardTidyService {
  active = false;
  /** True for a moment after a change, so items slide to their new places. */
  gliding = false;
  style: TidyStyle = 'rows';
  choices: TidyChoice[] = [];
  /** Space between neighbours in the even spacing style. */
  gap = readGap();

  private before = new Map<string, Saved>();
  private readonly rowsByHand = new Map<string, number>();
  private glideTimer?: ReturnType<typeof setTimeout>;
  private boardId = '';

  constructor(
    private main: BoardMainService,
    private history: BoardHistoryService,
    private render: NoteRenderService,
    private prefs: EditorPrefsService,
    private sanitizer: DomSanitizer,
  ) {}

  open(boardId: string): void {
    if (this.active) return;
    this.boardId = boardId;
    this.before = new Map(
      this.items.map((i) => [
        i.id,
        {
          ...rectOf(i),
          positionUpdated: i.positionUpdated,
          sizeUpdated: i.sizeUpdated,
          syncState: i.syncState,
        },
      ]),
    );
    this.rowsByHand.clear();
    // Rows picked by hand last time stay picked, so an untouched section is
    // recognised as already tidy.
    for (const memory of Object.values(this.remembered())) {
      for (const [id, rows] of Object.entries(memory.hand ?? {})) this.rowsByHand.set(id, rows);
    }
    const choice = (id: string, name: string, index: number): TidyChoice => ({
      id,
      name,
      index,
      chosen: true,
      rows: null,
      maxRows: 1,
      byHand: false,
    });
    this.choices = this.main.sections.length
      ? this.main.sections.map((s, i) => choice(s.id, itemTitle(s.name) || 'Section', i))
      : [choice(WHOLE_BOARD, 'Whole board', 0)];
    this.active = true;
    this.main.locked = true;
    this.refresh();
  }

  setStyle(style: TidyStyle): void {
    this.style = style;
    this.refresh();
  }

  setGap(gap: number): void {
    this.gap = Math.max(MIN_GAP, Math.min(MAX_GAP, Math.round(gap)));
    try {
      localStorage.setItem(GAP_KEY, String(this.gap));
    } catch {}
    this.refresh();
  }

  toggle(choice: TidyChoice): void {
    choice.chosen = !choice.chosen;
    this.refresh();
  }

  /** Add or remove the section at a point of the board. */
  toggleAt(x: number, y: number): void {
    const section = sectionOf({ x, y, width: 0, height: 0 }, this.main.sections);
    const choice = this.choices.find((c) => c.id === section?.id);
    if (choice) this.toggle(choice);
  }

  /** null goes back to the number that fits best. */
  setRows(choice: TidyChoice, rows: number | null): void {
    if (rows === null) this.rowsByHand.delete(choice.id);
    else this.rowsByHand.set(choice.id, Math.max(1, Math.min(choice.maxRows, rows)));
    this.refresh();
  }

  isChosen(item: BoardItem): boolean {
    return this.active && this.choices.some((c) => c.chosen && c.id === item.id);
  }

  get canKeep(): boolean {
    return this.choices.some((c) => c.chosen);
  }

  /** Accept what the board shows, as one undo step. */
  keep(): void {
    if (!this.active) return;
    const changes = this.items
      .map((i) => ({ item: i, old: this.before.get(i.id) }))
      .filter((c): c is { item: BoardItem; old: Saved } => !!c.old)
      .map(({ item, old }) => {
        const before = { x: old.x, y: old.y, width: old.width, height: old.height };
        const after = rectOf(item);
        const same = (Object.keys(before) as Array<keyof Rect>).every((k) => before[k] === after[k]);
        // Moved during the preview and back where it was: nothing to save.
        if (same) restoreFlags(item, old);
        return { id: item.id, before, after, same };
      })
      .filter((c) => !c.same)
      .map(({ id, before, after }) => ({ id, before, after }));
    if (changes.length) this.history.pushRects(changes);
    this.remember();
    this.close();
  }

  cancel(): void {
    if (!this.active) return;
    this.putBack();
    this.close();
    this.glide();
    this.main.bumpGeometry();
    this.main.updateBoard();
  }

  private close(): void {
    this.active = false;
    this.main.locked = false;
    this.choices = [];
    this.before.clear();
    this.measureHost?.remove();
    this.measureHost = null;
    this.measured.clear();
  }

  private get items(): BoardItem[] {
    return [...this.main.sections, ...this.main.notes, ...this.main.images, ...this.main.drawings];
  }

  private putBack(): void {
    for (const item of this.items) {
      const old = this.before.get(item.id);
      if (!old) continue;
      setRect(item, old);
      restoreFlags(item, old);
    }
  }

  private glide(): void {
    this.gliding = true;
    clearTimeout(this.glideTimer);
    this.glideTimer = setTimeout(() => {
      this.gliding = false;
      this.main.cdr?.detectChanges();
    }, GLIDE_MS + 50);
  }

  /** Show the layout for the current choices, worked out from where
   *  everything was when the panel opened. */
  private refresh(): void {
    this.glide();
    this.putBack();
    for (const c of this.choices) {
      c.rows = null;
      c.byHand = this.rowsByHand.has(c.id);
    }
    if (this.canKeep) this.arrange();
    this.main.bumpGeometry();
    this.main.updateBoard();
  }

  // ── Layout ────────────────────────────────────────────────────────────────

  private arrange(): void {
    const chosen = new Set(this.choices.filter((c) => c.chosen).map((c) => c.id));
    const { tops, loose, attached } = this.collect(chosen);
    // Even spacing keeps every size, so nothing needs measuring.
    const spaced = this.style === 'spaced';
    const columnWidth = spaced ? MIN_COLUMN : this.columnWidth(chosen);
    const all = flatten(tops);
    if (!spaced) for (const section of all) this.prepare(section, columnWidth);
    for (const c of this.choices) {
      const s = all.find((t) => t.id === c.id);
      c.maxRows = s ? Math.max(1, Math.min(8, s.items.length + s.nested.length)) : 1;
    }

    const options = { style: this.style, columnWidth, rows: this.rowsByHand, gap: this.gap };
    const places = new Map<string, Rect>();
    const put = (found: Map<string, Rect>) => found.forEach((rect, id) => places.set(id, rect));
    const kept = this.remembered();
    const showRows = (rows: ReadonlyMap<string, number>) => {
      for (const c of this.choices) c.rows = rows.get(c.id) ?? c.rows;
    };

    /** The section's new size, and its contents for any corner. */
    const layOut = (section: TidySection) => {
      const memory = kept[section.id];
      // Tidied like this before and not touched since: it stays as it is.
      if (memory && memory.mark === this.mark(section, chosen)) {
        showRows(new Map(Object.entries(memory.rows)));
        const { old } = section;
        // The whole board has no frame: its contents start where it starts.
        const inset = section.id === WHOLE_BOARD ? PADDING : 0;
        return {
          width: old.width,
          height: old.height,
          place: (x: number, y: number) => movedWith(section, x + inset - old.x, y + inset - old.y),
        };
      }
      const result = layoutSection(section, options);
      if (result) showRows(result.rows);
      return result;
    };

    // Chosen sections inside one that is not chosen keep their corner.
    for (const section of all) {
      if (!chosen.has(section.id) || tops.includes(section)) continue;
      const parent = all.find((p) => p.nested.some((n) => n.section === section));
      if (parent && chosen.has(parent.id)) continue;
      const result = layOut(section);
      if (!result) continue;
      const { x, y } = section.old;
      places.set(section.id, { x, y, width: result.width, height: result.height });
      put(result.place(x, y));
    }

    // Top level, from left to right. Neighbours that are both tidied stand next
    // to each other with their tops in line.
    const blocks = [...tops]
      .sort((a, b) => a.old.x - b.old.x)
      .map((section) => ({
        section,
        name: this.nameHeight(section.id),
        rect: { ...section.old },
        result: chosen.has(section.id) ? layOut(section) : null,
      }));
    for (const block of blocks) {
      if (block.section.id !== WHOLE_BOARD) continue;
      block.rect.x -= PADDING;
      block.rect.y -= PADDING;
    }
    const placed: Array<(typeof blocks)[number]> = [];
    for (const block of blocks) {
      if (!block.result) continue;
      const { old } = block.section;
      block.rect.width = block.result.width;
      block.rect.height = block.result.height;
      // The nearest tidied section on its left, at the same height.
      const neighbour = placed
        .filter(({ section: { old: p } }) => old.y < p.y + p.height && p.y < old.y + old.height && old.x >= p.x + p.width)
        .sort((a, b) => b.section.old.x + b.section.old.width - (a.section.old.x + a.section.old.width))[0];
      // Nothing that stays put stands between them.
      const between =
        neighbour &&
        blocks.some(
          ({ section: { old: o }, result }) =>
            !result &&
            o.x >= neighbour.section.old.x + neighbour.section.old.width &&
            o.x + o.width <= old.x &&
            o.y < old.y + old.height &&
            old.y < o.y + o.height,
        );
      if (neighbour && !between) {
        block.rect.x = neighbour.rect.x + neighbour.rect.width + SECTION_GAP;
        block.rect.y = neighbour.rect.y;
      }
      placed.push(block);
    }

    // Whatever is in the way of a section that grew makes room.
    const withName = (r: Rect, name: number): Rect => ({ ...r, y: r.y - name, height: r.height + name });
    const moves = pushApart(
      [...blocks.map((b) => withName(b.section.old, b.name)), ...loose.map(rectOf)],
      [...blocks.map((b) => withName(b.rect, b.name)), ...loose.map(rectOf)],
      SECTION_GAP,
    );
    blocks.forEach(({ section, rect, result }, i) => {
      const x = rect.x + moves[i].dx;
      const y = rect.y + moves[i].dy;
      if (result) {
        places.set(section.id, { x, y, width: rect.width, height: rect.height });
        put(result.place(x, y));
      } else if (moves[i].dx || moves[i].dy) {
        // Sections inside it may have been tidied already: move what is there.
        movedWith(section, 0, 0).forEach((old, id) => {
          const r = places.get(id) ?? old;
          places.set(id, { ...r, x: r.x + moves[i].dx, y: r.y + moves[i].dy });
        });
      }
    });
    loose.forEach((item, k) => {
      const { dx, dy } = moves[blocks.length + k];
      if (dx || dy) places.set(item.id, { ...rectOf(item), x: item.x + dx, y: item.y + dy });
    });

    const byId = new Map(this.items.map((i) => [i.id, i]));
    // Before their hosts move: the offset is taken from the old places.
    for (const [item, host] of attached) {
      const to = places.get(host.id);
      if (to) places.set(item.id, { ...rectOf(item), x: item.x + to.x - host.x, y: item.y + to.y - host.y });
    }
    places.forEach((rect, id) => {
      const item = byId.get(id);
      if (item) setRect(item, rect);
    });
  }

  /** The board as nested sections, plus what is in none of them. */
  private collect(chosen: ReadonlySet<string>) {
    const { notes, sections, images, drawings } = this.main;
    const attached = new Map<BoardItem, BoardItem>();
    const hosts = [...notes, ...images];
    for (const item of [...notes.filter((n) => n.hidden), ...images, ...drawings]) {
      const host = hosts.find(
        (h) =>
          h !== item &&
          !h.hidden &&
          !attached.has(h) &&
          h.width * h.height > item.width * item.height &&
          coveredBy(item, h) >= ATTACHED,
      );
      if (host) attached.set(item, host);
    }
    // Labels on a picture.
    for (const note of notes) {
      const picture = images.find(
        (i) =>
          !attached.has(i) &&
          i.width * i.height > note.width * note.height &&
          coveredBy(note, i) >= ATTACHED,
      );
      if (picture && !attached.has(note)) attached.set(note, picture);
    }
    this.hosts = new Set([...attached.values()].map((h) => h.id));

    const nodes = new Map<BoardItem, TidySection>(
      sections.map((s) => [
        s,
        { id: s.id, old: rectOf(s), items: [], nested: [], arrange: chosen.has(s.id) },
      ]),
    );
    const tops: TidySection[] = [];
    for (const [section, node] of nodes) {
      const parent = nodes.get(sectionOf(section, sections, true)!);
      if (parent) parent.nested.push({ section: node, nameHeight: this.nameHeight(section.id) });
      else tops.push(node);
    }
    const loose: BoardItem[] = [];
    for (const item of [...notes, ...images, ...drawings]) {
      if (attached.has(item)) continue;
      const node = nodes.get(sectionOf(item, sections)!);
      if (node) node.items.push(this.tidyItem(item));
      else loose.push(item);
    }
    if (!sections.length && loose.length) {
      tops.push({
        id: WHOLE_BOARD,
        old: around(loose.map(rectOf)),
        items: loose.splice(0).map((i) => this.tidyItem(i)),
        nested: [],
        arrange: true,
      });
    }
    return { tops, loose, attached };
  }

  /** Items with a picture or drawing on them: they keep their size, so it
   *  stays where it was put. */
  private hosts = new Set<string>();

  private tidyItem(item: BoardItem): TidyItem {
    const old = rectOf(item);
    return { id: item.id, old, spans: [1], stretch: false, fit: () => old };
  }

  /** Work out how each item fits columns of this width. */
  private prepare(section: TidySection, column: number): void {
    const byId = new Map([...this.main.notes, ...this.main.images].map((i) => [i.id, i]));
    for (const t of section.items) {
      const item = byId.get(t.id);
      const fixed = !item || this.hosts.has(t.id);
      if (item instanceof BoardImage && !fixed) {
        const ratio = item.height / item.width;
        // Close to a column wide: make it exactly that.
        if (Math.abs(item.width / column - 1) < 0.25) {
          t.fit = (width) => ({ width, height: width * ratio });
          continue;
        }
      } else if (item instanceof BoardNote && !fixed) {
        const height = this.noteHeight(item, column);
        const spans = Math.max(1, Math.ceil((this.neededWidth(item) + 28) / (column + 28)));
        t.spans = this.style === 'mosaic' && spans === 1 && height > column * 1.3 ? [1, 2] : [spans];
        t.stretch = true;
        t.fit = (width) => ({ width, height: this.noteHeight(item, width) });
        continue;
      }
      t.spans = [Math.max(1, Math.ceil((t.old.width + 28) / (column + 28)))];
    }
  }

  /** One column width for the board: what most notes have now, or need. */
  private columnWidth(chosen: ReadonlySet<string>): number {
    const { sections } = this.main;
    const notes = this.main.notes.filter(
      (n) => !sections.length || chosen.has(sectionOf(n, sections)?.id ?? WHOLE_BOARD),
    );
    if (!notes.length) return 600;
    const at = (list: number[], part: number) =>
      list.sort((a, b) => a - b)[Math.floor((list.length - 1) * part)];
    const usual = at(notes.map((n) => n.width), 0.5);
    const needed = at(notes.map((n) => this.neededWidth(n as BoardNote)), 0.85);
    return Math.round(Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, usual, needed)) / 10) * 10;
  }

  private nameHeight(sectionId: string): number {
    const section = this.main.sections.find((s) => s.id === sectionId);
    if (!section) return 0;
    const sizes = JSON.stringify(section.name).match(/"fontSize":"(\d+)/g) ?? [];
    const size = Math.max(27, ...sizes.map((s) => parseInt(s.replace(/\D/g, ''), 10)));
    return Math.round(size * 1.35 + 30);
  }

  // ── Measuring notes ───────────────────────────────────────────────────────

  private measureHost: HTMLElement | null = null;
  private readonly measured = new Map<
    string,
    { box: HTMLElement; heights: Map<number, number>; needed?: number }
  >();

  /** A copy of the note's text, laid out out of sight. */
  private measure(note: BoardNote, width: number) {
    if (!this.measureHost) {
      this.measureHost = document.createElement('div');
      this.measureHost.style.cssText =
        'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict';
      (this.main.boardRef?.nativeElement ?? document.body).appendChild(this.measureHost);
    }
    let entry = this.measured.get(note.id);
    if (!entry) {
      const box = document.createElement('div');
      const padding = note.options.padding ?? 0;
      box.style.cssText = `display:flex;position:absolute;box-sizing:border-box;border:1px solid;padding:${padding}px`;
      const vars = styleVars(styleOf(note.content), this.prefs.oldNoteFontSize);
      for (const [name, value] of Object.entries(vars)) box.style.setProperty(name, value);
      const editor = document.createElement('div');
      editor.className = 'content-editor content-static';
      editor.style.cssText = 'height:auto;min-width:0';
      const text = document.createElement('div');
      text.className = 'ProseMirror tiptap';
      text.innerHTML =
        this.sanitizer.sanitize(SecurityContext.HTML, this.render.render(note.content)) ?? '';
      editor.appendChild(text);
      box.appendChild(editor);
      this.measureHost.appendChild(box);
      this.measured.set(note.id, (entry = { box, heights: new Map() }));
    }
    entry.box.style.width = `${width}px`;
    return entry;
  }

  private noteHeight(note: BoardNote, width: number): number {
    if (!itemTitle(note.content)) return note.height;
    const key = Math.round(width);
    const known = this.measured.get(note.id)?.heights.get(key);
    if (known !== undefined) return known;
    const entry = this.measure(note, key);
    const height = Math.max(80, Math.ceil(entry.box.offsetHeight) + 12);
    entry.heights.set(key, height);
    return height;
  }

  /** Narrowest width that does not cut off code or tables, up to what the note
   *  has now. */
  private neededWidth(note: BoardNote): number {
    const entry = this.measure(note, MIN_COLUMN);
    if (entry.needed === undefined) {
      const editor = entry.box.firstElementChild as HTMLElement;
      const over = [editor, ...Array.from(editor.querySelectorAll('pre'))].map(
        (el) => el.scrollWidth - el.clientWidth,
      );
      entry.needed = MIN_COLUMN + Math.max(0, ...over);
    }
    return Math.min(note.width, entry.needed);
  }

  // ── Pressing Tidy up again ────────────────────────────────────────────────
  // A section nobody touched since it was tidied must not be shuffled around, so
  // each one's outcome is remembered in the browser.

  private get memoryKey(): string {
    return `board.tidy:${this.boardId}`;
  }

  private remembered(): Record<
    string,
    { mark: string; rows: Record<string, number>; hand?: Record<string, number> }
  > {
    try {
      return JSON.parse(localStorage.getItem(this.memoryKey) ?? '{}');
    } catch {
      return {};
    }
  }

  private remember(): void {
    const chosen = new Set(this.choices.filter((c) => c.chosen).map((c) => c.id));
    const memory = this.remembered();
    for (const section of flatten(this.collect(chosen).tops)) {
      if (!chosen.has(section.id)) continue;
      const rows: Record<string, number> = {};
      const hand: Record<string, number> = {};
      for (const s of flatten([section])) {
        const count = this.choices.find((c) => c.id === s.id)?.rows;
        if (count) rows[s.id] = count;
        const picked = this.rowsByHand.get(s.id);
        if (picked && this.style === 'rows') hand[s.id] = picked;
      }
      memory[section.id] = { mark: this.mark(section, chosen), rows, hand };
    }
    try {
      localStorage.setItem(this.memoryKey, JSON.stringify(memory));
    } catch {}
  }

  /** Changes when anything in the section, or how it is tidied, changes. */
  private mark(section: TidySection, chosen: ReadonlySet<string>): string {
    const { x, y } = section.old;
    const parts: unknown[] = [this.style, this.style === 'spaced' ? this.gap : 0];
    for (const s of flatten([section])) {
      parts.push(s.id, chosen.has(s.id), this.style === 'rows' ? this.rowsByHand.get(s.id) ?? 0 : 0);
      parts.push(s.old.x - x, s.old.y - y, s.old.width, s.old.height);
      for (const i of s.items) {
        const item = this.main.notes.find((n) => n.id === i.id);
        const length = item ? JSON.stringify(item.content).length : 0;
        parts.push(i.id, i.old.x - x, i.old.y - y, i.old.width, i.old.height, length);
      }
    }
    let hash = 5381;
    for (const char of JSON.stringify(parts)) hash = ((hash * 33) ^ char.charCodeAt(0)) >>> 0;
    return hash.toString(36);
  }
}

function readGap(): number {
  try {
    const gap = parseInt(localStorage.getItem(GAP_KEY) ?? '', 10);
    if (gap >= MIN_GAP && gap <= MAX_GAP) return gap;
  } catch {}
  return 40;
}

function flatten(sections: TidySection[]): TidySection[] {
  return sections.flatMap((s) => [s, ...flatten(s.nested.map((n) => n.section))]);
}

function rectOf({ x, y, width, height }: Rect): Rect {
  return { x, y, width, height };
}

function setRect(item: BoardItem, r: Rect): void {
  // A drawing is drawn from its points, its size follows from them.
  item.x = r.x;
  item.y = r.y;
  if (item instanceof BoardDrawing) return;
  item.width = r.width;
  item.height = r.height;
}

function restoreFlags(item: BoardItem, saved: Saved): void {
  item.positionUpdated = saved.positionUpdated;
  item.sizeUpdated = saved.sizeUpdated;
  item.syncState = saved.syncState;
}

function around(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}
