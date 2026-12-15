import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { sectionHue } from '../board-item/section-colors';
import { BoardTidyService, TidyChoice } from './board-tidy.service';
import type { TidyStyle } from './tidy-layout';

/** Box for choosing how to tidy the board; the board behind it is the preview. */
@Component({
  selector: 'app-board-tidy',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './board-tidy.component.html',
  styleUrl: './board-tidy.component.scss',
})
export class BoardTidyComponent {
  readonly styles: Array<{ id: TidyStyle; name: string; about: string }> = [
    { id: 'rows', name: 'Rows', about: 'As many rows as each section needs. Use − and + to change it.' },
    { id: 'columns', name: 'Columns', about: 'Even columns, all notes the same width.' },
    { id: 'mosaic', name: 'Big and small', about: 'Long notes become twice as wide.' },
  ];
  readonly hue = sectionHue;

  constructor(readonly tidy: BoardTidyService) {}

  get about(): string {
    return this.styles.find((s) => s.id === this.tidy.style)!.about;
  }

  trackById = (_: number, choice: TidyChoice): string => choice.id;
}
