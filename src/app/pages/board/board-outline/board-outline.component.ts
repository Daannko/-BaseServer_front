import { CommonModule } from '@angular/common';
import { Component, DoCheck, EventEmitter, Input, Output } from '@angular/core';
import { BoardItem } from '../board-item/board-item.data';
import { sectionOf } from '../board-item/containment';
import { itemTitle } from '../board-item/item-title';
import { sectionHue } from '../board-item/section-colors';
import { BoardMainService } from '../board-main.service';

interface OutlineNote {
  item: BoardItem;
  title: string;
}

interface OutlineGroup {
  /** null: notes that are in no section. */
  section: BoardItem | null;
  title: string;
  hue: string;
  notes: OutlineNote[];
}

/** Tops this close count as one line when notes are listed in reading order. */
const SAME_LINE = 150;

/** The board's sections and notes as a list; a click goes to one. */
@Component({
  selector: 'app-board-outline',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './board-outline.component.html',
  styleUrl: './board-outline.component.scss',
})
export class BoardOutlineComponent implements DoCheck {
  @Input() notes: BoardItem[] = [];
  @Input() sections: BoardItem[] = [];
  @Output() go = new EventEmitter<BoardItem>();
  @Output() closed = new EventEmitter<void>();

  groups: OutlineGroup[] = [];

  constructor(private main: BoardMainService) {}

  ngDoCheck(): void {
    // Nothing in the list changes while the board is being panned.
    if (!this.main.isDragging) this.groups = outline(this.notes, this.sections);
  }

  trackGroup = (_: number, g: OutlineGroup): string => g.section?.id ?? '';
  trackNote = (_: number, n: OutlineNote): string => n.item.id;
}

export function outline(notes: BoardItem[], sections: BoardItem[]): OutlineGroup[] {
  const groups = new Map<BoardItem | null, OutlineGroup>();
  sections.forEach((section, i) =>
    groups.set(section, {
      section,
      title: itemTitle(section.name) || 'Section',
      hue: sectionHue(i),
      notes: [],
    }),
  );
  const loose: OutlineGroup = { section: null, title: 'Not in a section', hue: '', notes: [] };
  for (const item of notes) {
    const group = groups.get(sectionOf(item, sections)) ?? loose;
    group.notes.push({ item, title: itemTitle(item.content) || 'Empty note' });
  }
  const list = inReadingOrder([...groups.values()], (g) => g.section!);
  if (loose.notes.length) list.push(loose);
  for (const g of list) g.notes = inReadingOrder(g.notes, (n) => n.item);
  return list;
}

/** Line by line, each from the left. */
function inReadingOrder<T>(list: T[], itemOf: (entry: T) => BoardItem): T[] {
  const rest = [...list].sort((a, b) => itemOf(a).y - itemOf(b).y);
  const result: T[] = [];
  while (rest.length) {
    const lineEnd = itemOf(rest[0]).y + SAME_LINE;
    const end = rest.findIndex((e) => itemOf(e).y > lineEnd);
    const line = rest.splice(0, end < 0 ? rest.length : end);
    result.push(...line.sort((a, b) => itemOf(a).x - itemOf(b).x));
  }
  return result;
}
