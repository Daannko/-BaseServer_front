import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SvgIconComponent } from '../../../helpers/svg-icon/svg-icon.component';
import { EditorPrefsService } from '../board-editor-prefs.service';
import { LineAlign, LineStyle, MAX_GAP, NewNote, styleVars } from '../board-note/note-style';

/** Options: how the first line and the text of new notes look. */
@Component({
  selector: 'app-board-note-style',
  standalone: true,
  imports: [SvgIconComponent],
  templateUrl: './board-note-style.component.html',
  styleUrl: './board-note-style.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BoardNoteStyleComponent {
  private readonly prefs = inject(EditorPrefsService);
  readonly note = computed(() => this.prefs.newNote);
  readonly lines = [
    { key: 'title', label: 'First line' },
    { key: 'text', label: 'Text' },
  ] as const;
  readonly aligns: LineAlign[] = ['left', 'center', 'right'];
  readonly maxGap = MAX_GAP;

  readonly vars = computed(() => styleVars(this.note(), 0));
  readonly gapLines = computed(() => Array.from({ length: this.note().gap }));

  setLine(key: 'title' | 'text', change: Partial<LineStyle>): void {
    this.save({ ...this.note(), [key]: { ...this.note()[key], ...change } });
  }

  setSize(key: 'title' | 'text', field: HTMLInputElement): void {
    this.setLine(key, { size: this.numberIn(field, this.note()[key].size) });
  }

  setGap(field: HTMLInputElement): void {
    this.save({ ...this.note(), gap: this.numberIn(field, this.note().gap) });
  }

  /** The number in a field, within its limits. Puts `current` back if there is none. */
  private numberIn(field: HTMLInputElement, current: number): number {
    const typed = Math.round(field.valueAsNumber);
    const value = Number.isNaN(typed) ? current : Math.min(+field.max, Math.max(+field.min, typed));
    field.value = String(value);
    return value;
  }

  private save(note: NewNote): void {
    this.prefs.newNote = note;
  }
}
