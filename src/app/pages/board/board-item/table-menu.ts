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
    { label: 'Add row above', action: () => addRow(editor, 'before') },
    { label: 'Add row below', action: () => addRow(editor, 'after') },
    { label: 'Add column left', action: () => addColumn(editor, 'before') },
    { label: 'Add column right', action: () => addColumn(editor, 'after') },
    {
      label: 'Row',
      separator: true,
      children: [
        { label: 'Move up', disabled: !can.moveUp, action: () => move(editor, 'row', -1) },
        { label: 'Move down', disabled: !can.moveDown, action: () => move(editor, 'row', 1) },
        { label: `Duplicate ${rowLabel}`, disabled: !can.duplicateRow, action: () => duplicate(editor, 'row') },
        { label: 'First row is a header', separator: true, checked: info.headerRow, action: run('toggleHeaderRow') },
      ],
    },
    {
      label: 'Column',
      children: [
        { label: 'Move left', disabled: !can.moveLeft, action: () => move(editor, 'column', -1) },
        { label: 'Move right', disabled: !can.moveRight, action: () => move(editor, 'column', 1) },
        { label: `Duplicate ${colLabel}`, disabled: !can.duplicateColumn, action: () => duplicate(editor, 'column') },
        { label: 'Sort A to Z', separator: true, disabled: !can.sort, action: () => sortRows(editor, 1) },
        { label: 'Sort Z to A', disabled: !can.sort, action: () => sortRows(editor, -1) },
        { label: 'First column is a header', separator: true, checked: info.headerColumn, action: run('toggleHeaderColumn') },
        { label: 'Equal columns, full width', action: () => fitTable(editor) },
      ],
    },
    info.canSplit
      ? { label: 'Split cell', separator: true, action: run('splitCell') }
      : { label: 'Merge cells', separator: true, disabled: !info.canMerge, action: run('mergeCells') },
    { label: rows * cols > 1 ? 'Clear cells' : 'Clear cell', action: () => clearCells(editor) },
    { label: `Delete ${rowLabel}`, separator: true, danger: true, action: () => deleteRow(editor) },
    { label: `Delete ${colLabel}`, danger: true, action: () => deleteColumn(editor) },
    { label: 'Delete table', danger: true, action: run('deleteTable') },
  ];
}
