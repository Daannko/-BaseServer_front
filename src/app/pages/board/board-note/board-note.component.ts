import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  Output,
  EventEmitter,
  ViewChild,
  OnDestroy,
  AfterViewInit,
  TemplateRef,
  HostListener,
  HostBinding,
  ChangeDetectorRef,
} from '@angular/core';
import { merge, Subscription } from 'rxjs';
import { BoardItem } from '../board-item/board-item.data';
import { BoardNote, NoteOptions, DEFAULT_NOTE_OPTIONS } from './board-note.data';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { SvgIconComponent } from '../../../helpers/svg-icon/svg-icon.component';
import { QuerySelectComponent } from '../../common/query-select/query-select.component';
import { ColorPaletteComponent, DEFAULT_PALETTE_COLORS } from '../../common/color-palette/color-palette.component';
import { ItemRect, ItemResizeDirective } from '../board-item/item.resize.directive';
import { ItemMoveDirective, Position } from '../board-item/item.move.directive';
import { TiptapService } from '../board-item/tiptap.service';
import { tableMenu } from '../board-item/table-menu';
import { Reveal, revealKey } from '../board-item/reveal-mark';
import { selectCellAt } from '../board-item/table-tools';
import { BoardMainService } from '../board-main.service';
import { BoardRevealService } from '../board-reveal.service';
import type { ContextMenuItem } from '../../common/context-menu/context-menu.component';
import { BoardSnapService } from '../board-snap.service';
import { BoardHistoryService } from '../board-history.service';
import { BoardSelectionService } from '../board-selection.service';
import { EditorPrefsService } from '../board-editor-prefs.service';
import { BoardDebugService } from '../board-debug.service';
import { extractPlainText, toggleDetailsAt } from '../../../helpers/rich-text.util';
import { NoteRenderService } from './note-render.service';
import { NoteStyle, styleOf, styleVars } from './note-style';
import { readingOrder } from '../board-clipboard';
import type { Anchor } from '../board-ask/ask-session';
import { BoardAskService } from '../board-ask/board-ask.service';
import { pastePlainText } from '../board-item/plain-paste';
import { SnackBarService } from '../../../service/snackbar.service';
import { FAR_ZOOM, itemTitle } from '../board-item/item-title';
import type { SafeHtml } from '@angular/platform-browser';

@Component({
  selector: 'app-board-note',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    SvgIconComponent,
    QuerySelectComponent,
    ColorPaletteComponent,
    ItemResizeDirective,
    ItemMoveDirective,
  ],
  providers: [TiptapService],
  templateUrl: './board-note.component.html',
  styleUrl: './board-note.component.scss',
  // OnPush: this component re-renders only when its own template/host events
  // fire, its inputs change, or it's explicitly marked. External mutations
  // (group moves, undo, AI edits) flow through main.itemsChanged$ /
  // selection.changed$ → markForCheck (see constructor).
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardNoteComponent implements OnDestroy, AfterViewInit {
  @Input() tile!: BoardItem;
  @Input() zoom = 1;
  @Output() navbarChange = new EventEmitter<{ template: TemplateRef<any>; context: any }>();
  @Output() deleteTile = new EventEmitter<void>();
  @ViewChild('contentElement', { static: false }) contentElement!: ElementRef;
  @ViewChild('navbarContentTemplate', { static: false }) navbarContentTemplate!: TemplateRef<any>;

  @HostBinding('style.zIndex') get hostZIndex() { return this.tile?.zIndex ?? 1; }
  @HostBinding('style.left.px') get hostLeft() { return this.tile?.x ?? 0; }
  @HostBinding('style.top.px') get hostTop() { return this.tile?.y ?? 0; }
  @HostBinding('style.width.px') get hostWidth() { return this.tile?.width ?? 0; }
  @HostBinding('style.height.px') get hostHeight() { return this.tile?.height ?? 0; }
  @HostBinding('style.--tile-min') get hostTileMin() {
    return Math.max(this.tile?.width ?? 0, this.tile?.height ?? 0) + 'px';
  }
  @HostBinding('attr.data-item-id') get itemIdAttr() { return this.tile?.id ?? null; }

  get isSelected(): boolean { return this.selection.isSelected(this.tile); }

  isColorPaletteVisible = false;
  isBgPaletteVisible = false;
  deleteConfirmPending = false;
  isFocused = false;
  isOptionsPanelOpen = false;

  get noteOptions(): NoteOptions {
    return (this.tile as BoardNote).options ?? DEFAULT_NOTE_OPTIONS;
  }

  setNoteOption<K extends keyof NoteOptions>(key: K, value: NoteOptions[K]): void {
    (this.tile as BoardNote).options[key] = value;
  }

  onOptionNumberInput(key: 'padding', event: Event) {
    const val = (event.target as HTMLInputElement).value.trim();
    const num = parseFloat(val);
    this.setNoteOption(key, val === '' || isNaN(num) ? null : Math.max(0, num));
  }

  @HostBinding('style.--board-zoom') get boardZoomVar() {
    return String(this.zoom);
  }

  @HostBinding('style.--note-pad-v') get notePadV() {
    return `${this.noteOptions.padding ?? 0}px`;
  }
  @HostBinding('style.--note-pad-h') get notePadH() {
    return `${this.noteOptions.padding ?? 0}px`;
  }

  /** Per-corner border-radius (TL TR BR BL). A corner that sits flush against
   *  an aligned neighbour is squared off so touching items read as one block;
   *  every free corner keeps the normal radius. Recomputed live, so it updates
   *  while dragging/snapping. */
  // Cache for noteRadius: this getter is bound in the template and scans every
  // board element, so without a cache it costs O(N) per note per CD pass —
  // O(N²) board-wide every frame during pan/zoom. The corner-squaring only
  // depends on element geometry, so we recompute only when the board's
  // geometryVersion changes or this note's own rect moves.
  private radiusCache = '';
  private radiusVer = -1;
  private radiusSig = '';

  get noteRadius(): string {
    const a = this.tile;
    if (!a) return '0px';
    const sig = `${a.x},${a.y},${a.width},${a.height}`;
    if (this.radiusVer === this.main.geometryVersion && this.radiusSig === sig) {
      return this.radiusCache;
    }
    this.radiusVer = this.main.geometryVersion;
    this.radiusSig = sig;
    this.radiusCache = this.computeNoteRadius();
    return this.radiusCache;
  }

  private computeNoteRadius(): string {
    const a = this.tile;
    const R = 14;
    if (!a) return `${R}px`;
    const px = (square: boolean) => (square ? '0px' : `${R}px`);

    const aL = a.x, aR = a.x + a.width, aT = a.y, aB = a.y + a.height;
    const eps = 1; // world-px tolerance (snapped edges are equal after rounding)

    let tl = false, tr = false, br = false, bl = false;
    const items = [...this.main.notes, ...this.main.sections, ...this.main.images];
    for (const o of items) {
      if (o.id === a.id || o.hidden) continue;
      const oL = o.x, oR = o.x + o.width, oT = o.y, oB = o.y + o.height;
      const coversY = (y: number) => oT <= y + eps && oB >= y - eps;
      const coversX = (x: number) => oL <= x + eps && oR >= x - eps;
      const onRight = Math.abs(oL - aR) <= eps;
      const onLeft = Math.abs(oR - aL) <= eps;
      const onTop = Math.abs(oB - aT) <= eps;
      const onBottom = Math.abs(oT - aB) <= eps;

      if ((onLeft && coversY(aT)) || (onTop && coversX(aL))) tl = true;
      if ((onRight && coversY(aT)) || (onTop && coversX(aR))) tr = true;
      if ((onRight && coversY(aB)) || (onBottom && coversX(aR))) br = true;
      if ((onLeft && coversY(aB)) || (onBottom && coversX(aL))) bl = true;
    }
    return `${px(tl)} ${px(tr)} ${px(br)} ${px(bl)}`;
  }

  private static readonly DEFAULT_RECENT_BG_COLORS: string[] = [
    'rgba(255, 213, 79, 0.13)',
    'rgba(100, 190, 255, 0.13)',
    'rgba(100, 210, 120, 0.12)',
    'rgba(255, 100, 100, 0.12)',
  ];

  private static readonly DEFAULT_RECENT_BORDER_COLORS: string[] = [
    'rgba(255, 213, 79, 0.6)',
    'rgba(100, 190, 255, 0.6)',
    'rgba(100, 210, 120, 0.55)',
    'rgba(255, 100, 100, 0.55)',
  ];

  recentBgColors: string[] = [...BoardNoteComponent.DEFAULT_RECENT_BG_COLORS];
  recentBorderColors: string[] = [...BoardNoteComponent.DEFAULT_RECENT_BORDER_COLORS];
  recentTextColors: string[] = [...DEFAULT_PALETTE_COLORS];

  /** So far away that only the name can be read. */
  get far(): boolean {
    return this.zoom < FAR_ZOOM && !this.isEditing;
  }

  get title(): string {
    return itemTitle(this.tile.content);
  }

  get noteBgColor(): string | null {
    return (this.tile as BoardNote).bgColor ?? null;
  }

  setBgColor(color: string | null): void {
    (this.tile as BoardNote).bgColor = color;
    if (color !== null) {
      this.recentBgColors = [color, ...this.recentBgColors.filter(c => c !== color)].slice(0, 4);
    }
  }

  get noteBorderColor(): string | null {
    return (this.tile as BoardNote).borderColor ?? null;
  }

  setBorderColor(color: string | null): void {
    (this.tile as BoardNote).borderColor = color;
    if (color !== null) {
      this.recentBorderColors = [color, ...this.recentBorderColors.filter(c => c !== color)].slice(0, 4);
    }
  }

  onBgPaletteChange(color: string | null): void {
    (this.tile as BoardNote).bgColor = color;
  }

  onBorderPaletteChange(color: string | null): void {
    (this.tile as BoardNote).borderColor = color;
  }

  onTextColorPick(color: string | null): void {
    if (color !== null) this.tiptap.setTextColor(color, this.contentEditor);
  }

  /** Final pick — prepend to the text-color recents (mirrors bg/border). */
  rememberTextColor(color: string | null): void {
    if (color === null) return;
    this.recentTextColors = [
      color,
      ...this.recentTextColors.filter(c => c !== color),
    ].slice(0, 9);
  }

  onHighlightPick(color: string | null): void {
    if (color === null) {
      this.tiptap.unsetHighlight(this.contentEditor);
    } else {
      this.tiptap.setHighlight(color, this.contentEditor);
    }
  }

  get noteBorderWidth(): number {
    return (this.tile as BoardNote).borderWidth ?? 1;
  }

  onBorderWidthInput(event: Event): void {
    (this.tile as BoardNote).borderWidth = parseFloat((event.target as HTMLInputElement).value);
  }

  /** Clear = no background, no border color, no text. Gets a visible outline so it stays findable. */
  get isClear(): boolean {
    const empty = this.isEditing
      ? (this.tiptap.contentEditor?.isEmpty ?? true)
      : this.plainText.trim() === '';
    return (
      this.noteBgColor === null &&
      this.noteBorderColor === null &&
      empty
    );
  }

  get noteBorderGlow(): string | null {
    const match = this.noteBorderColor?.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!match) return null;
    const alpha = Math.min(1, parseFloat(match[4] ?? '1') * 0.28);
    return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${alpha})`;
  }

  private navbarPinned = false;
  private isDraggingTile = false;
  private deleteConfirmTimeout?: ReturnType<typeof setTimeout>;
  private resizeObserver?: ResizeObserver;

  constructor(
    private host: ElementRef<HTMLElement>,
    public tiptap: TiptapService,
    private main: BoardMainService,
    private snap: BoardSnapService,
    private history: BoardHistoryService,
    private selection: BoardSelectionService,
    public debug: BoardDebugService,
    private noteRender: NoteRenderService,
    private editorPrefs: EditorPrefsService,
    private reveal: BoardRevealService,
    private ask: BoardAskService,
    private snackBar: SnackBarService,
    private cdr: ChangeDetectorRef,
  ) {
    // OnPush escape hatch: peer-driven changes (another element's drag moving
    // this note in a group / squaring its corners, undo/redo, AI content
    // edits, selection changes) don't touch this component's inputs or events.
    this.externalChanges = merge(
      this.main.itemsChanged$,
      this.selection.changed$,
    ).subscribe(() => this.cdr.markForCheck());
    this.externalChanges.add(this.main.finishEditing$.subscribe(() => this.exitEditMode()));
  }

  private externalChanges: Subscription;

  private _styleVars: Record<string, string> | null = null;
  private _styleVarsOf: NoteStyle | null = null;
  /** Looks of text without a style of its own. */
  get styleVars(): Record<string, string> {
    const style = styleOf(this.tile.content);
    if (!this._styleVars || style !== this._styleVarsOf) {
      this._styleVars = styleVars(style, this.editorPrefs.oldNoteFontSize);
      this._styleVarsOf = style;
    }
    return this._styleVars;
  }

  /** True while a live tiptap editor is mounted on this note (i.e. it's being
   *  edited). Unfocused notes render static HTML instead — see renderedHtml. */
  isEditing = false;

  /** Static rendered HTML of the note content, identical to the editor. Memoized
   *  by content reference so it only re-renders when the content actually
   *  changes (the getter is bound in the template). */
  private _htmlCache: SafeHtml = '';
  private _htmlSrc: unknown = undefined;
  get renderedHtml(): SafeHtml {
    const doc = (this.tile as BoardNote).content;
    if (this._htmlSrc === doc) return this._htmlCache;
    this._htmlSrc = doc;
    this._htmlCache = this.noteRender.render(doc);
    return this._htmlCache;
  }

  /** Plain-text fallback shown when the rich-text editor is disabled for
   *  performance debugging. Derived from the note's content document.
   *  Memoized by content reference — the getter is bound in the template, so
   *  without the cache extractPlainText() would re-traverse the whole doc on
   *  every change-detection pass (96× per tick during pan). */
  private _plainTextCache = '';
  private _plainTextSrc: unknown = undefined;
  get plainText(): string {
    const doc = (this.tile as BoardNote).content;
    if (this._plainTextSrc === doc) return this._plainTextCache;
    this._plainTextSrc = doc;
    this._plainTextCache = extractPlainText(doc as any);
    return this._plainTextCache;
  }

  // Rect snapshot at the start of a move/resize gesture, for history.
  private gestureBefore: { x: number; y: number; width: number; height: number } | null = null;
  private rectSnapshot() {
    return { x: this.tile.x, y: this.tile.y, width: this.tile.width, height: this.tile.height };
  }

  get contentEditor(): Editor { return this.tiptap.contentEditor!; }

  clearSelectionHighlight() { this.tiptap.clearSelectionHighlight(); }

  /** Starts editing a note that was just made. */
  start() {
    this.enterEditMode(undefined, 'start');
    this.grow();
  }

  // ── Growing with the text ─────────────────────────────────────────────────

  /** False when part of the text is below the bottom edge. */
  showsAllText(): boolean {
    return this.hiddenHeight() <= 1;
  }

  /** Makes the note a little higher than its text, if it is too low for it. */
  grow(): void {
    this.cdr.detectChanges();
    const hidden = this.hiddenHeight();
    if (hidden <= 0) return;
    this.tile.height += hidden + 8;
    // The board sets this too, but later than the text is measured again.
    this.host.nativeElement.style.height = `${this.tile.height}px`;
    this.main.bumpGeometry();
    this.cdr.detectChanges();
  }

  private hiddenHeight(): number {
    const body = this.host.nativeElement.querySelector<HTMLElement>('.note-body');
    const text = body?.querySelector('.content-editor');
    if (!body || !text) return 0;
    // The browser does not lay out text that is off the screen.
    body.style.contentVisibility = 'visible';
    const hidden = text.scrollHeight - text.clientHeight;
    body.style.contentVisibility = '';
    return hidden;
  }

  /** Whether the text fitted at the last change of the text or the size. */
  private fits = true;

  /** The note grows while text is typed. One that hides some of its text was
   *  made that small by the user, and stays so. */
  private growWhileEditing(editor: Editor): void {
    this.fits = this.showsAllText();
    let toggles = openToggles(editor.state.doc);
    editor.on('update', () => {
      // A note makes room for an open toggle by itself, until it is closed.
      const before = toggles;
      toggles = openToggles(editor.state.doc);
      if (this.fits && toggles === before) this.grow();
      this.fits = this.showsAllText();
    });
  }

  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDown(ev: MouseEvent) {
    const path = (ev.composedPath?.() ?? []) as EventTarget[];
    if (path.includes(this.host.nativeElement)) return;
    this.isFocused = false;
    this.isOptionsPanelOpen = false;
    this.navbarPinned = false;
    // Keep the selection highlight alive only while interacting with this
    // note's toolbar — the font/color pickers live in the shared navbar
    // (outside the host), and the persistent decoration is what keeps the
    // selection visible there. Any other outside click drops the highlight.
    const onToolbar = path.some(
      (t) =>
        t instanceof HTMLElement &&
        !!t.closest('.navbar-tile-controls, .table-controls, .color-palette'),
    );
    if (!onToolbar) {
      // Background panning calls preventDefault(), so the browser never clears
      // the DOM selection on its own; drop it together with the persistent
      // highlight decoration (which survives blur until told otherwise).
      const selection = window.getSelection();
      if (
        selection &&
        this.contentElement?.nativeElement?.contains(selection.anchorNode)
      ) {
        selection.removeAllRanges();
      }
      this.tiptap.clearSelectionHighlight();
      // Clicking anywhere outside this note (and not on its toolbar) ends
      // editing: save the content and tear down the live editor back to static.
      if (this.isEditing && !this.tiptap.hasActiveSelection) {
        this.exitEditMode();
        return;
      }
    }
    if (!this.isDraggingTile && !this.tiptap.hasActiveSelection) {
      this.tile.forceToRender = false;
    }
  }

  ngAfterViewInit() {
    this.debug.tickMount();
    this.main.noteViews.set(this.tile.id, this);
    // No editor is created up front: unfocused notes render static HTML
    // (see renderedHtml / template). A live editor is mounted only on demand in
    // enterEditMode() — so the board holds at most one contentEditable at a time
    // instead of one per note.
  }

  /** Click on the static note body: show or hide board elements, follow a
   *  board-link, show or hide a toggle, else enter edit mode. */
  onStaticClick(e: MouseEvent): void {
    if (this.clickReveal(e)) return;
    const path = (e.composedPath?.() ?? []) as EventTarget[];
    const linkEl = path.find(
      (p): p is HTMLElement =>
        p instanceof HTMLElement && p.hasAttribute('data-board-link'),
    );
    const targetId = linkEl?.getAttribute('data-board-link');
    if (targetId) {
      e.preventDefault();
      this.main.navigateToLink(targetId);
      return;
    }
    const summary = path.find(
      (p): p is HTMLElement => p instanceof HTMLElement && p.tagName === 'SUMMARY',
    );
    if (summary) {
      // The doc holds the open state, so the static render and the editor agree.
      e.preventDefault();
      const root = summary.closest('.ProseMirror');
      const index = Array.from(root?.querySelectorAll('details') ?? []).indexOf(
        summary.parentElement as HTMLDetailsElement,
      );
      this.tile.content = toggleDetailsAt(this.tile.content, index);
      return;
    }
    this.enterEditMode(e);
  }

  /** Switch the elements controlled by the clicked text, if it is such text. */
  private clickReveal(e: MouseEvent): boolean {
    const key = revealKeyAt(e);
    if (key === null || !this.reveal.toggle(this.tile, key)) return false;
    e.preventDefault();
    return true;
  }

  /** Double click on a toggle line or show/hide text edits it. The first click
   *  re-renders the note and replaces the line, so the browser sends no dblclick:
   *  use the second press. */
  onStaticMouseDown(e: MouseEvent): void {
    if (e.detail === 2 && (e.target as HTMLElement).closest('summary, [data-board-reveal]')) {
      e.preventDefault();
      this.enterEditMode(e);
    }
  }

  /** Right click on the note. Show/hide text and tables add their own items; a
   *  table's are for the clicked cell or, when that is one of the selected
   *  cells, for all of them. With Shift, text being edited gets the browser's
   *  menu, which has the spelling suggestions. */
  onContextMenu(e: MouseEvent): void {
    if (this.main.drawMode || this.main.locked || this.reveal.picking) return;
    e.stopPropagation();
    if (e.shiftKey && this.isEditing) return;
    e.preventDefault();
    const key = revealKeyAt(e);
    const inTable = !!(e.target as HTMLElement).closest('table');
    // Before the table menu moves the caret.
    const items = [this.askItem(), this.pastePlainItem(e)];
    if (key !== null) {
      const [first, ...rest] = this.revealMenu(key);
      items.push({ ...first, separator: true }, ...rest);
    }
    if (inTable) {
      this.enterEditMode(e);
      const editor = this.tiptap.contentEditor;
      if (editor && selectCellAt(editor.view, e)) {
        const [first, ...rest] = tableMenu(editor);
        items.push({ ...first, separator: true }, ...rest);
      }
    }
    this.main.openMenu(e, items);
  }

  /** Ask AI about the selected text, else about all selected notes when this is
   *  one of them, else about this note. */
  private askItem(): ContextMenuItem {
    const selection = this.tiptap.contentEditor?.state.selection;
    const text = selection && !selection.empty
      ? this.contentEditor.state.doc.textBetween(selection.from, selection.to, ' ').trim()
      : '';
    const notes = this.isSelected
      ? this.selection.items.filter((i): i is BoardNote => i instanceof BoardNote)
      : [];
    let label = 'Ask AI about this note';
    if (text) label = 'Ask AI about the selected text';
    else if (notes.length > 1) label = `Ask AI about ${notes.length} notes`;
    const range = text ? selection!.toJSON() : null;
    const anchor = text ? this.selectionAnchor() : null;
    return {
      label,
      icon: 'ai-sparkle',
      action: () => {
        // Saves what was typed; the window works on the note's content.
        this.exitEditMode();
        // Same selection again: puts the board's toolbar in place of the note's.
        this.selection.set(this.selection.items);
        this.ask.open(text || notes.length < 2 ? [this.tile as BoardNote] : readingOrder(notes), range, anchor);
      },
    };
  }

  /** Where the selected text is in the note. */
  private selectionAnchor(): Anchor {
    const { view } = this.contentEditor;
    const { from, to } = view.state.selection;
    const [start, end] = [view.domAtPos(from), view.domAtPos(to)];
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rect = range.getBoundingClientRect();
    const corner = this.main.toScreen(this.tile.x, this.tile.y);
    const inNote = (px: number, origin: number) => (px - origin) / this.main.zoom;
    return {
      top: inNote(rect.top, corner.y),
      left: inNote(rect.left, corner.x),
      right: inNote(rect.right, corner.x),
    };
  }

  private pastePlainItem(e: MouseEvent): ContextMenuItem {
    return {
      label: 'Paste as normal text',
      icon: 'editor-paste-text',
      shortcut: 'Ctrl+Shift+V',
      action: async () => {
        this.enterEditMode(e);
        let text: string;
        try {
          text = await navigator.clipboard.readText();
        } catch {
          // Not allowed, or a plain http address, where pages can't read it.
          this.snackBar.info('The browser does not let the menu paste here. Press Ctrl+Shift+V instead.');
          return;
        }
        const view = this.tiptap.contentEditor?.view;
        if (!view) return;
        if (!pastePlainText(view, text)) this.snackBar.info('There is no text to paste');
        view.focus();
      },
    };
  }

  private revealMenu(key: string): ContextMenuItem[] {
    const { open, targets } = this.reveal.state(this.tile, key);
    return [
      {
        label: open ? 'Hide items' : 'Show items',
        icon: open ? 'eye-off' : 'eye',
        disabled: !targets.length,
        action: () => this.reveal.toggle(this.tile, key),
      },
      {
        label: 'Choose items',
        icon: 'pick-items',
        action: () => {
          this.exitEditMode();
          this.reveal.pickAgain(this.tile, key);
        },
      },
      {
        label: 'Remove show/hide link',
        icon: 'close-x',
        action: () => this.reveal.remove(this.tile, key),
      },
    ];
  }

  /** Toolbar: choose what the selected text shows and hides. In text that
   *  already does, change its choice. */
  pickRevealItems(): void {
    const editor = this.tiptap.contentEditor;
    if (!editor) return;
    let { from, to } = editor.state.selection;
    const key = editor.isActive('boardReveal')
      ? revealKey(editor.getAttributes('boardReveal') as Reveal)
      : null;
    const label = editor.state.doc.textBetween(from, to, ' ');
    // A double click also selects the space after the word.
    from += label.length - label.trimStart().length;
    to -= label.length - label.trimEnd().length;
    // The editor closes when the user clicks elsewhere, so finish with it first.
    this.exitEditMode();
    if (key !== null) this.reveal.pickAgain(this.tile, key);
    else if (label.trim()) this.reveal.pickForText(this.tile, { from, to }, label);
  }

  /** Mount a live tiptap editor on this note and focus it. No-op if already
   *  editing or if a perf-debug flag disables editors. `event` is the click that
   *  opened the editor, so the caret can land where the user clicked. */
  enterEditMode(event?: MouseEvent, caret: 'start' | 'end' = 'end'): void {
    if (this.isEditing) return;
    if (
      this.debug.renderFlatSquares ||
      this.debug.renderBareSquares ||
      this.debug.disableEditor
    )
      return;

    this.isEditing = true;
    this.isFocused = true;
    this.tile.forceToRender = true;
    // Render the editor host element (*ngIf="isEditing") before mounting.
    this.cdr.detectChanges();
    this.setupEditor();

    // Focus WITHOUT scrolling. The note/board are clipped (overflow: clip) so
    // they aren't scroll containers, but scrollIntoView:false also stops
    // ProseMirror from trying to reveal the caret — which otherwise scrolled an
    // ancestor and shifted the whole board (camera drift, notes culling out).
    const ed = this.tiptap.contentEditor;
    if (ed) {
      const coords = event
        ? ed.view.posAtCoords({ left: event.clientX, top: event.clientY })
        : null;
      if (coords) {
        ed.chain().setTextSelection(coords.pos).focus(undefined, { scrollIntoView: false }).run();
      } else {
        ed.chain().focus(caret, { scrollIntoView: false }).run();
      }
    }
    this.requestNavbar(this.navbarContentTemplate);
  }

  /** Save content, tear down the live editor, and fall back to static HTML. */
  exitEditMode(): void {
    if (!this.isEditing) return;
    const ed = this.tiptap.contentEditor;
    // Only write back when the doc actually changed during this edit session.
    // getJSON() always returns a fresh object, so an unconditional assign would
    // trip the reference-equality content setter and mark the note dirty on
    // every click-away — re-saving notes that were never edited. Compare against
    // the snapshot taken at edit start (same editor → same normalization).
    if (ed && JSON.stringify(ed.getJSON()) !== this.editInitialJson) {
      this.tile.content = ed.getJSON();
    }
    this.editInitialJson = null;
    this.removeDocumentMouseUp?.();
    this.removeDocumentMouseUp = undefined;
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.reveal.editors.delete(this.tile.id);
    this.tiptap.destroyEditors();
    this.isEditing = false;
    this.isFocused = false;
    this._htmlSrc = undefined; // force a fresh static render of the new content
    if (!this.navbarPinned) this.tile.forceToRender = false;
    this.cdr.detectChanges();
  }

  /** Wire the live editor + its DOM listeners. Runs only while editing, so the
   *  content host (#contentElement) exists. */
  /** Doc JSON snapshot taken when editing starts, so exitEditMode can tell
   *  whether the content actually changed (vs. a no-op focus/blur). */
  private editInitialJson: string | null = null;

  private setupEditor(): void {
    this.tiptap.initEditors({
      tile: this.tile,
      contentElement: this.contentElement.nativeElement,
    });
    if (this.tiptap.contentEditor) {
      this.growWhileEditing(this.tiptap.contentEditor);
      this.reveal.editors.set(this.tile.id, this.tiptap.contentEditor);
    }
    this.editInitialJson = JSON.stringify(
      this.tiptap.contentEditor?.getJSON() ?? null,
    );

    const contentRoot = this.contentElement.nativeElement as HTMLElement;
    contentRoot.addEventListener('click', (e: MouseEvent) => {
      // A drag that selects text, or a double click, is for editing it.
      if (e.detail === 1 && this.tiptap.contentEditor?.state.selection.empty && this.clickReveal(e)) {
        return;
      }
      // Clicking board-linked text jumps the camera to its target element.
      const path = (e.composedPath?.() ?? []) as EventTarget[];
      const linkEl = path.find(
        (p): p is HTMLElement =>
          p instanceof HTMLElement && p.hasAttribute('data-board-link'),
      );
      const targetId = linkEl?.getAttribute('data-board-link');
      if (targetId) {
        e.preventDefault();
        this.main.navigateToLink(targetId);
        return;
      }
      this.isFocused = true;
      this.requestNavbar(this.navbarContentTemplate);
    });

    this.tiptap.onFocusCallback = () => {
      if (!this.navbarPinned && !this.isDraggingTile) {
        this.tile.forceToRender = false;
      }
    };

    const onDocumentMouseUp = () => {
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) {
        if (contentRoot.contains(selection.anchorNode)) {
          this.requestNavbar(this.navbarContentTemplate);
        }
      }
    };
    document.addEventListener('mouseup', onDocumentMouseUp);
    this.removeDocumentMouseUp = () =>
      document.removeEventListener('mouseup', onDocumentMouseUp);

    contentRoot.addEventListener('mousemove', (e: MouseEvent) => {
      const el = (e.target as HTMLElement) || null;
      if (el?.tagName === 'IMG') { contentRoot.style.cursor = 'grab'; return; }
      const path = (e.composedPath?.() ?? []) as EventTarget[];
      const anchor = path.find((p): p is HTMLAnchorElement => p instanceof HTMLAnchorElement);
      if (anchor) { contentRoot.style.cursor = 'pointer'; return; }
      contentRoot.style.cursor = 'text';
    });

    this.resizeObserver = new ResizeObserver(() => {
      const el = contentRoot;
      const st = el.scrollTop;
      el.scrollTop = st + 1;
      el.scrollTop = st;
    });
    this.resizeObserver.observe(contentRoot);
  }

  onTileWorldRectChange(r: ItemRect) {
    const prev: ItemRect = {
      x: this.tile.x,
      y: this.tile.y,
      width: this.tile.width,
      height: this.tile.height,
    };
    if (!this.gestureBefore) this.gestureBefore = prev;
    const s = this.snap.snapResize(r, prev, this.tile.id);
    this.tile.x = s.x; this.tile.y = s.y;
    this.tile.width = s.width; this.tile.height = s.height;
    this.main.bumpGeometry();
  }

  onTileWorldPosChange(p: Position) {
    if (this.selection.isGroupMoving(this.tile)) {
      const c = this.snap.snapGroupMove(
        this.selection.items,
        p.x - this.tile.x,
        p.y - this.tile.y,
        p.lockedAxis,
      );
      this.selection.moveGroupTo(this.tile, this.tile.x + c.dx, this.tile.y + c.dy, p.lockedAxis);
      this.main.bumpGeometry();
      return;
    }
    const s = this.snap.snapMove(
      { x: p.x, y: p.y, width: this.tile.width, height: this.tile.height },
      this.tile.id,
      p.lockedAxis,
    );
    this.tile.x = s.x; this.tile.y = s.y;
    this.main.bumpGeometry();
  }

  onDeleteClick(event: MouseEvent) {
    event.stopPropagation();
    this.triggerDelete();
  }

  /** Two-step delete: first call arms the confirm ("Delete?"), second deletes. */
  private triggerDelete() {
    if (this.deleteConfirmPending) {
      clearTimeout(this.deleteConfirmTimeout);
      this.deleteConfirmPending = false;
      this.deleteTile.emit();
    } else {
      this.deleteConfirmPending = true;
      this.deleteConfirmTimeout = setTimeout(() => { this.deleteConfirmPending = false; }, 2500);
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(ev: KeyboardEvent) {
    if (!this.isFocused) return;
    if (ev.key !== 'Delete' && ev.key !== 'Backspace') return;
    if (isTextEditingActive()) return;
    ev.preventDefault();
    this.triggerDelete();
  }

  private removeDocumentMouseUp?: () => void;

  ngOnDestroy() {
    this.debug.tickDestroy();
    if (this.main.noteViews.get(this.tile.id) === this) this.main.noteViews.delete(this.tile.id);
    this.externalChanges.unsubscribe();
    clearTimeout(this.deleteConfirmTimeout);
    this.removeDocumentMouseUp?.();
    this.resizeObserver?.disconnect();
    if (this.isEditing) this.reveal.editors.delete(this.tile.id);
    this.tiptap.destroyEditors();
  }

  requestNavbar(template: TemplateRef<any>) {
    if (!template) return;
    this.navbarPinned = true;
    this.tile.forceToRender = true;
    this.navbarChange.emit({ template, context: { tile: this.tile } });
  }

  onMoveStart() {
    this.selection.beginGroupMove(this.tile);
    this.main.beginElementDrag([this.tile.id]);
    this.isDraggingTile = true;
    this.tile.forceToRender = true;
    this.gestureBefore = this.rectSnapshot();
  }
  onMoveEnd() {
    const wasGroup = this.selection.isGroupMoving(this.tile);
    this.main.endElementDrag();
    this.isDraggingTile = false;
    if (!this.navbarPinned) this.tile.forceToRender = false;
    this.snap.clearGuides();
    if (wasGroup) {
      // The selection service records one undo step for the whole group.
      this.selection.endGroupMove();
      this.gestureBefore = null;
      return;
    }
    if (this.gestureBefore) { this.history.pushRect(this.tile, this.gestureBefore); this.gestureBefore = null; }
  }

  onResizeEnd() {
    this.snap.clearGuides();
    this.fits = this.showsAllText();
    if (this.gestureBefore) { this.history.pushRect(this.tile, this.gestureBefore); this.gestureBefore = null; }
  }

}

function openToggles(doc: PMNode): number {
  let open = 0;
  doc.descendants((node) => {
    if (node.type.name === 'details' && node.attrs['open']) open++;
  });
  return open;
}

/** Key of the show/hide text under the mouse, or null. */
function revealKeyAt(e: MouseEvent): string | null {
  const el = (e.target as HTMLElement).closest?.('[data-board-reveal]');
  return el?.getAttribute('data-board-reveal') || null;
}

/** True when focus is in a text field / rich-text editor, so Delete/Backspace
 *  should edit text rather than remove the board element. */
function isTextEditingActive(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return (
    !!el &&
    (el.isContentEditable ||
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA')
  );
}
