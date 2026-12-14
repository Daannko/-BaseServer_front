import type { Editor } from '@tiptap/core';
import type { ContextMenuItem } from '../../common/context-menu/context-menu.component';
import {
  addColumn,
  addRow,
  clearCells,
  deleteColumn,
  deleteRow,
  duplicate,
  fitTable,
  move,
  selectionSize,
  sortRows,
  tableCan,
  tableInfo,
} from './table-tools';

/** Right-click menu for the table at the caret or cell selection. */
export function tableMenu(editor: Editor): ContextMenuItem[] {
  const info = tableInfo(editor);
  if (!info) return [];
  const can = tableCan(editor);
  const { rows, cols } = selectionSize(editor);
  const rowLabel = rows > 1 ? `${rows} rows` : 'row';
  const colLabel = cols > 1 ? `${cols} columns` : 'column';
  const run = (command: 'mergeCells' | 'splitCell' | 'toggleHeaderRow' | 'toggleHeaderColumn' | 'deleteTable') =>
    () => {
      editor.chain().focus(undefined, { scrollIntoView: false })[command]().run();
    };

  return [
    { label: 'Add row above', icon: 'table-add-row-before', action: () => addRow(editor, 'before') },
    { label: 'Add row below', icon: 'table-add-row-after', action: () => addRow(editor, 'after') },
    { label: 'Add column left', icon: 'table-add-column-before', action: () => addColumn(editor, 'before') },
    { label: 'Add column right', icon: 'table-add-column-after', action: () => addColumn(editor, 'after') },
    {
      label: 'Row', icon: 'table-row',
      separator: true,
      children: [
        { label: 'Move up', icon: 'move-up', disabled: !can.moveUp, action: () => move(editor, 'row', -1) },
        { label: 'Move down', icon: 'move-down', disabled: !can.moveDown, action: () => move(editor, 'row', 1) },
        { label: `Duplicate ${rowLabel}`, icon: 'duplicate', disabled: !can.duplicateRow, action: () => duplicate(editor, 'row') },
        { label: 'First row is a header', icon: 'table-freeze-row', separator: true, checked: info.headerRow, action: run('toggleHeaderRow') },
      ],
    },
    {
      label: 'Column', icon: 'table-column',
      children: [
        { label: 'Move left', icon: 'move-left', disabled: !can.moveLeft, action: () => move(editor, 'column', -1) },
        { label: 'Move right', icon: 'move-right', disabled: !can.moveRight, action: () => move(editor, 'column', 1) },
        { label: `Duplicate ${colLabel}`, icon: 'duplicate', disabled: !can.duplicateColumn, action: () => duplicate(editor, 'column') },
        { label: 'Sort A to Z', icon: 'sort-az', separator: true, disabled: !can.sort, action: () => sortRows(editor, 1) },
        { label: 'Sort Z to A', icon: 'sort-za', disabled: !can.sort, action: () => sortRows(editor, -1) },
        { label: 'First column is a header', icon: 'table-freeze-column', separator: true, checked: info.headerColumn, action: run('toggleHeaderColumn') },
        { label: 'Equal columns, full width', icon: 'table-fit', action: () => fitTable(editor) },
      ],
    },
    info.canSplit
      ? { label: 'Split cell', icon: 'table-split-cell', separator: true, action: run('splitCell') }
      : { label: 'Merge cells', icon: 'table-merge-cells', separator: true, disabled: !info.canMerge, action: run('mergeCells') },
    { label: rows * cols > 1 ? 'Clear cells' : 'Clear cell', icon: 'eraser', action: () => clearCells(editor) },
    { label: `Delete ${rowLabel}`, icon: 'table-delete-row', separator: true, danger: true, action: () => deleteRow(editor) },
    { label: `Delete ${colLabel}`, icon: 'table-delete-column', danger: true, action: () => deleteColumn(editor) },
    { label: 'Delete table', icon: 'table-delete', danger: true, action: run('deleteTable') },
  ];
}
