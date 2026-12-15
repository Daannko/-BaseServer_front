import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output } from '@angular/core';

/** Small bar at the bottom right: note list, Tidy up, zoom, whole board. */
@Component({
  selector: 'app-board-tools',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './board-tools.component.html',
  styleUrl: './board-tools.component.scss',
})
export class BoardToolsComponent {
  @Input() zoom = 1;
  @Input() listOpen = false;
  @Output() toggleList = new EventEmitter<void>();
  @Output() tidy = new EventEmitter<void>();
  @Output() zoomBy = new EventEmitter<number>();
  @Output() actualSize = new EventEmitter<void>();
  @Output() wholeBoard = new EventEmitter<void>();

  get percent(): number {
    return Math.round(this.zoom * 100);
  }
}
