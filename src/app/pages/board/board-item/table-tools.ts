import type { Editor } from '@tiptap/core';
import { Table } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import {
  TableMap,
  columnResizingPluginKey,
  isInTable,
  selectedRect,
} from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';

/**
 * Everything notes do with tables beyond what tiptap ships.
 *
 * Column widths are kept as pixel `colwidth` attributes that add up to at most
 * the width of the note, so a table never runs out of its note and looks the
 * same in the editor and in the static render.
 */

/** Narrowest a column can be dragged to, in note pixels. */
const MIN_COL_WIDTH = 40;

/** What the table controls need to know about the table at the caret. */
export interface TableInfo {
  headerRow: boolean;
  headerColumn: boolean;
  canMerge: boolean;
  canSplit: boolean;
}

export function tableInfo(editor: Editor): TableInfo | null {
  if (!isInTable(editor.state)) return null;
  const { table, map } = selectedRect(editor.state);
  return {
    ...headersOf(table, map),
    canMerge: editor.can().mergeCells(),
    canSplit: editor.can().splitCell(),
  };
}

/** New table as wide as the text, with equal columns. Does nothing inside a
 *  table: a table in a cell is never what the button is meant for. */
export function insertTable(editor: Editor, rows = 3, cols = 3): void {
  if (isInTable(editor.state)) return;
  const available = textWidthAtCaret(editor.view);
  editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .insertTable({ rows, cols, withHeaderRow: true })
    .command(({ tr }) => {
      const pos = tablePosAround(tr);
      if (pos !== null && available) {
        setColumnWidths(tr, pos, Array(cols).fill(available / cols));
      }
      return true;
    })
    .run();
}

export function addRow(editor: Editor, side: 'before' | 'after'): void {
  if (!isInTable(editor.state)) return;
  const { top, table, map, tableStart } = selectedRect(editor.state);
  const headers = headersOf(table, map);
  const chain = editor.chain().focus(undefined, { scrollIntoView: false });
  (side === 'before' ? chain.addRowBefore() : chain.addRowAfter())
    .command(({ tr }) => {
      // A row added above the header row takes over as the header.
      if (side === 'before' && top === 0 && headers.headerRow) {
        setHeaders(tr, tableStart - 1, headers, (row) => row < 2);
      }
      return true;
    })
    .run();
}

export function addColumn(editor: Editor, side: 'before' | 'after'): void {
  if (!isInTable(editor.state)) return;
  const { left, right, table, map, tableStart } = selectedRect(editor.state);
  const headers = headersOf(table, map);
  const measured = measureTable(editor.view, tableStart - 1);
  const chain = editor.chain().focus(undefined, { scrollIntoView: false });
  (side === 'before' ? chain.addColumnBefore() : chain.addColumnAfter())
    .command(({ tr }) => {
      if (measured) {
        // The new column gets an average width; when that doesn't fit, all
        // columns shrink together.
        const { widths, available } = measured;
        const total = sum(widths);
        const next = [...widths];
        next.splice(side === 'before' ? left : right, 0, total / widths.length);
        const scale = Math.min(1, Math.max(total, available) / sum(next));
        setColumnWidths(tr, tableStart - 1, next.map((w) => w * scale));
      }
      if (side === 'before' && left === 0 && headers.headerColumn) {
        setHeaders(tr, tableStart - 1, headers, (_row, col) => col < 2);
      }
      return true;
    })
    .run();
}

/** Deletes the selected rows, or the table when that leaves nothing. */
export function deleteRow(editor: Editor): void {
  if (!isInTable(editor.state)) return;
  const { top, bottom, left, map, tableStart } = selectedRect(editor.state);
  const chain = editor.chain().focus(undefined, { scrollIntoView: false });
  if (bottom - top >= map.height) {
    chain.deleteTable().run();
    return;
  }
  chain
    .deleteRow()
    .command(({ tr }) => caretToCell(tr, tableStart - 1, top, left))
    .run();
}

/** Deletes the selected columns, or the table when that leaves nothing. */
export function deleteColumn(editor: Editor): void {
  if (!isInTable(editor.state)) return;
  const { left, right, top, map, tableStart } = selectedRect(editor.state);
  const chain = editor.chain().focus(undefined, { scrollIntoView: false });
  if (right - left >= map.width) {
    chain.deleteTable().run();
    return;
  }
  chain
    .deleteColumn()
    .command(({ tr }) => caretToCell(tr, tableStart - 1, top, left))
    .run();
}

/** Equal columns across the full width of the text. */
export function fitTable(editor: Editor): void {
  if (!isInTable(editor.state)) return;
  const { map, tableStart } = selectedRect(editor.state);
  const measured = measureTable(editor.view, tableStart - 1);
  if (!measured) return;
  editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .command(({ tr }) => {
      const each = measured.available / map.width;
      setColumnWidths(tr, tableStart - 1, Array(map.width).fill(each));
      return true;
    })
    .run();
}

/**
 * Table with its own column dragging. The stock one changes a single column, so
 * the table grows out of the note, and ignores the board zoom, so the border
 * drifts away from the mouse. Here a border between two columns moves width
 * from one to the other; the outer border resizes the last column, up to the
 * width of the note. Hover detection stays with the stock plugin.
 */
export const NoteTable = Table.extend({
  addProseMirrorPlugins() {
    return [
      // Before the stock plugin, so this mousedown wins.
      new Plugin({
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => startColumnDrag(view, event),
          },
        },
      }),
      ...(this.parent?.() ?? []),
    ];
  },
}).configure({ resizable: true });

function startColumnDrag(view: EditorView, event: MouseEvent): boolean {
  const handle = columnResizingPluginKey.getState(view.state)?.activeHandle ?? -1;
  if (handle < 0 || event.button !== 0 || !view.editable) return false;

  const $cell = view.state.doc.resolve(handle);
  const tablePos = $cell.before(-1);
  const map = TableMap.get($cell.node(-1));
  const col = map.findCell($cell.pos - $cell.start(-1)).right - 1;
  const measured = measureTable(view, tablePos);
  if (!measured) return false;

  event.preventDefault();
  const { dom, cols, widths, scale, available } = measured;
  const startX = event.clientX;
  const isLast = col === map.width - 1;
  let next = widths;

  const onMove = (e: MouseEvent) => {
    // Button released outside the window.
    if (!(e.buttons & 1)) return onUp();
    const wanted = (e.clientX - startX) / scale;
    const min = Math.min(0, MIN_COL_WIDTH - widths[col]);
    const max = isLast
      ? Math.max(0, available - sum(widths))
      : Math.max(0, widths[col + 1] - MIN_COL_WIDTH);
    const delta = Math.min(max, Math.max(min, wanted));
    next = [...widths];
    next[col] += delta;
    if (!isLast) next[col + 1] -= delta;
    cols.forEach((el, i) => {
      el.style.minWidth = '';
      el.style.width = `${next[i]}px`;
    });
    dom.style.minWidth = '';
    dom.style.width = `${sum(next)}px`;
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (view.isDestroyed) return;
    const tr = view.state.tr.setMeta(columnResizingPluginKey, { setDragging: null });
    if (next !== widths) setColumnWidths(tr, tablePos, next);
    view.dispatch(tr);
  };

  // Marks the drag for the stock plugin, so it keeps this border highlighted.
  view.dispatch(
    view.state.tr.setMeta(columnResizingPluginKey, {
      setDragging: { startX, startWidth: widths[col] },
    }),
  );
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  return true;
}

/** Rendered column widths in note pixels, i.e. without the board zoom. */
function measureTable(view: EditorView, tablePos: number) {
  const wrapper = view.nodeDOM(tablePos) as HTMLElement | null;
  const dom = wrapper?.querySelector?.('table');
  if (!wrapper || !dom || !dom.offsetWidth) return null;
  const scale = dom.getBoundingClientRect().width / dom.offsetWidth;
  const cols = Array.from(
    dom.querySelectorAll<HTMLElement>(':scope > colgroup > col'),
  );
  const widths = cols.map((el) => el.getBoundingClientRect().width / scale);
  if (!widths.length || widths.some((w) => !w)) return null;
  return { dom, cols, widths, scale, available: wrapper.clientWidth };
}

/** Width a block at the caret can take, in note pixels. */
function textWidthAtCaret(view: EditorView): number {
  const { $from } = view.state.selection;
  const block = $from.depth ? view.nodeDOM($from.before()) : null;
  return block instanceof HTMLElement ? block.clientWidth : view.dom.clientWidth;
}

function setColumnWidths(tr: Transaction, tablePos: number, widths: number[]): void {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return;
  const map = TableMap.get(table);
  if (map.width !== widths.length) return;
  // Down, not to the nearest: the sum must not exceed the note.
  const rounded = widths.map((w) => Math.max(1, Math.floor(w)));
  for (const cellPos of new Set(map.map)) {
    const { left, right } = map.findCell(cellPos);
    tr.setNodeAttribute(tablePos + 1 + cellPos, 'colwidth', rounded.slice(left, right));
  }
}

/** A header row or column is one made of header cells only. With a single row
 *  or column both would match, so the row wins. */
function headersOf(table: PMNode, map: TableMap) {
  const isHeader = (row: number, col: number) =>
    table.nodeAt(map.map[row * map.width + col])?.type.name === 'tableHeader';
  const all = (n: number, test: (i: number) => boolean) =>
    Array.from({ length: n }, (_, i) => i).every(test);
  const headerRow = all(map.width, (col) => isHeader(0, col));
  const headerColumn =
    all(map.height, (row) => isHeader(row, 0)) && !(headerRow && map.height === 1);
  return { headerRow, headerColumn };
}

/** Make the cells picked by `match` header or normal cells per `headers`. */
function setHeaders(
  tr: Transaction,
  tablePos: number,
  headers: { headerRow: boolean; headerColumn: boolean },
  match: (row: number, col: number) => boolean,
): void {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return;
  const map = TableMap.get(table);
  const { tableHeader, tableCell } = table.type.schema.nodes;
  for (const cellPos of new Set(map.map)) {
    const { top, left } = map.findCell(cellPos);
    if (!match(top, left)) continue;
    const header = (headers.headerRow && top === 0) || (headers.headerColumn && left === 0);
    tr.setNodeMarkup(
      tablePos + 1 + cellPos,
      header ? tableHeader : tableCell,
      table.nodeAt(cellPos)!.attrs,
    );
  }
}

/** Caret to a cell, or the nearest one left. Deleting the last row or column
 *  would otherwise drop it into the text after the table. */
function caretToCell(tr: Transaction, tablePos: number, row: number, col: number): boolean {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return true;
  const map = TableMap.get(table);
  const index =
    Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1);
  const cellStart = tablePos + 1 + map.map[index] + 1;
  tr.setSelection(TextSelection.near(tr.doc.resolve(cellStart)));
  return true;
}

function tablePosAround(tr: Pick<EditorState, 'selection'>): number | null {
  const { $from } = tr.selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'table') return $from.before(d);
  }
  return null;
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
