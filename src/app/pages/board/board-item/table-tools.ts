import type { Editor } from '@tiptap/core';
import { Table } from '@tiptap/extension-table';
import { Fragment } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import {
  CellSelection,
  TableMap,
  cellAround,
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

/** Rows and columns the selection covers; 1 and 1 for a caret. */
export function selectionSize(editor: Editor): { rows: number; cols: number } {
  const { top, bottom, left, right } = selectedRect(editor.state);
  return { rows: bottom - top, cols: right - left };
}

/**
 * Which of the actions below make sense here. The header row and column stay
 * first, so nothing moves past them. A merged cell that sticks out of the rows
 * or columns involved blocks the action: half a merged cell can't move.
 */
export function tableCan(editor: Editor) {
  const { top, bottom, left, right, table, map } = selectedRect(editor.state);
  const { headerRow, headerColumn } = headersOf(table, map);
  const firstRow = headerRow ? 1 : 0;
  const firstCol = headerColumn ? 1 : 0;
  const rowCuts = (...at: number[]) => at.every((i) => isClean(map, 'row', i));
  const colCuts = (...at: number[]) => at.every((i) => isClean(map, 'column', i));
  const bodyCuts = Array.from({ length: map.height - firstRow }, (_, i) => i + firstRow);
  return {
    moveUp: top > firstRow && rowCuts(top - 1, top, bottom),
    moveDown: top >= firstRow && bottom < map.height && rowCuts(top, bottom, bottom + 1),
    moveLeft: left > firstCol && colCuts(left - 1, left, right),
    moveRight: left >= firstCol && right < map.width && colCuts(left, right, right + 1),
    duplicateRow: rowCuts(top, bottom),
    duplicateColumn: colCuts(left, right),
    sort: map.height - firstRow > 1 && rowCuts(...bodyCuts),
  };
}

type Axis = 'row' | 'column';

/** Move the selected rows or columns one place. */
export function move(editor: Editor, axis: Axis, by: 1 | -1): void {
  const rect = selectedRect(editor.state);
  const [from, to, size] =
    axis === 'row'
      ? [rect.top, rect.bottom, rect.map.height]
      : [rect.left, rect.right, rect.map.width];
  const order = range(0, size);
  order.splice(from + by, 0, ...order.splice(from, to - from));
  rearrange(editor, axis, order, from + by);
}

/** Copy the selected rows or columns right after themselves. */
export function duplicate(editor: Editor, axis: Axis): void {
  const { top, bottom, left, right, map } = selectedRect(editor.state);
  const [from, to, size] = axis === 'row' ? [top, bottom, map.height] : [left, right, map.width];
  rearrange(editor, axis, [...range(0, to), ...range(from, size)], to);
}

/** Sort the rows by the column of the caret. The header row stays, empty cells
 *  go last, and cells holding plain numbers compare as numbers. */
export function sortRows(editor: Editor, direction: 1 | -1): void {
  const { left, top, table, map } = selectedRect(editor.state);
  const first = headersOf(table, map).headerRow ? 1 : 0;
  const text = (row: number) =>
    table.nodeAt(map.map[row * map.width + left])?.textContent.trim() ?? '';
  const body = range(first, map.height).sort((a, b) => {
    const [x, y] = [text(a), text(b)];
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    return direction * compareText(x, y);
  });
  rearrange(editor, 'row', [...range(0, first), ...body], top < first ? top : first + body.indexOf(top));
}

/** Empty the selected cells, or the cell of the caret. */
export function clearCells(editor: Editor): void {
  const rect = selectedRect(editor.state);
  const { table, map, tableStart } = rect;
  editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .command(({ tr }) => {
      // Back to front, so earlier positions stay valid.
      for (const pos of map.cellsInRect(rect).sort((a, b) => b - a)) {
        const cell = table.nodeAt(pos)!;
        const start = tableStart + pos + 1;
        tr.replaceWith(
          start,
          start + cell.content.size,
          cell.type.createAndFill()!.content,
        );
      }
      caretToCell(tr, tableStart - 1, rect.top, rect.left);
      return true;
    })
    .run();
}

/** Caret to the cell under the pointer, unless it is in the selection already.
 *  False when the pointer is not over a cell. */
export function selectCellAt(view: EditorView, event: MouseEvent): boolean {
  const el = document.elementFromPoint(event.clientX, event.clientY)?.closest('td, th');
  if (!el || !view.dom.contains(el)) return false;
  const { doc, selection } = view.state;
  const cell = cellAround(doc.resolve(view.posAtDOM(el, 0)));
  if (!cell) return false;
  if (isCellSelected(view.state, cell.pos)) return true;

  const inside = (pos: number) => cellAround(doc.resolve(pos))?.pos === cell.pos;
  if (selection instanceof TextSelection && inside(selection.from) && inside(selection.to)) {
    return true;
  }
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
  const $pos = doc.resolve(at !== undefined && inside(at) ? at : cell.pos + 1);
  view.dispatch(view.state.tr.setSelection(TextSelection.near($pos)));
  return true;
}

function isCellSelected(state: EditorState, cellPos: number): boolean {
  let found = false;
  if (state.selection instanceof CellSelection) {
    state.selection.forEachCell((_cell, pos) => (found ||= pos === cellPos));
  }
  return found;
}

/** Rebuild the table with its rows or columns in `order` (old indexes, where a
 *  repeated one makes a copy), then put the caret in row or column `caret`. */
function rearrange(editor: Editor, axis: Axis, order: number[], caret: number): void {
  const { top, left, table, map, tableStart } = selectedRect(editor.state);
  const tablePos = tableStart - 1;
  const headers = headersOf(table, map);
  const size = axis === 'row' ? map.height : map.width;
  const grows = order.length > size;
  const measured = grows && axis === 'column' ? measureTable(editor.view, tablePos) : null;

  const rows =
    axis === 'row'
      ? order.map((row) => table.child(row))
      : range(0, map.height).map((row) =>
          table.child(row).copy(
            Fragment.from(
              order.flatMap((col) => {
                const pos = map.map[row * map.width + col];
                const rect = map.findCell(pos);
                // A merged cell is listed once, at its top left.
                return rect.top === row && rect.left === col ? [table.nodeAt(pos)!] : [];
              }),
            ),
          ),
        );

  editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .command(({ tr }) => {
      tr.replaceWith(tableStart, tableStart + table.content.size, rows);
      if (measured) {
        const widths = order.map((col) => measured.widths[col]);
        const room = Math.max(sum(measured.widths), measured.available);
        const scale = Math.min(1, room / sum(widths));
        setColumnWidths(tr, tablePos, widths.map((w) => w * scale));
      }
      // The copy of a header row or column is a normal one.
      if (grows) {
        setHeaders(tr, tablePos, headers, (row, col) => {
          const index = axis === 'row' ? row : col;
          return index >= caret && order[index] === 0;
        });
      }
      return caretToCell(
        tr,
        tablePos,
        axis === 'row' ? caret : top,
        axis === 'row' ? left : caret,
      );
    })
    .run();
}

/** No merged cell crosses the line before row or column `index`. */
function isClean(map: TableMap, axis: Axis, index: number): boolean {
  const { width, height } = map;
  if (index <= 0 || index >= (axis === 'row' ? height : width)) return true;
  return axis === 'row'
    ? range(0, width).every((col) => map.map[index * width + col] !== map.map[(index - 1) * width + col])
    : range(0, height).every((row) => map.map[row * width + index] !== map.map[row * width + index - 1]);
}

function compareText(a: string, b: string): number {
  const [x, y] = [toNumber(a), toNumber(b)];
  if (!isNaN(x) && !isNaN(y)) return x - y;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** "1 200,50" and "15%" count as numbers too. */
function toNumber(text: string): number {
  return Number(text.replace(/\s/g, '').replace(',', '.').replace(/%$/, ''));
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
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
            mousedown: (view, event) =>
              keepCellsOnRightClick(view, event) || startColumnDrag(view, event),
          },
        },
      }),
      ...(this.parent?.() ?? []),
    ];
  },
}).configure({ resizable: true });

/** A right click on selected cells is for their menu. Left to the browser it
 *  would put the caret in one cell and drop the selection. */
function keepCellsOnRightClick(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 2) return false;
  const el = (event.target as HTMLElement).closest('td, th');
  const cell = el && cellAround(view.state.doc.resolve(view.posAtDOM(el, 0)));
  if (!cell || !isCellSelected(view.state, cell.pos)) return false;
  event.preventDefault();
  return true;
}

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
