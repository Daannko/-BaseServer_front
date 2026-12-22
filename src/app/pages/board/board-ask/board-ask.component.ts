import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, inject, input } from '@angular/core';
import { SvgIconComponent } from '../../../helpers/svg-icon/svg-icon.component';
import { SnackBarService } from '../../../service/snackbar.service';
import { BoardHistoryService } from '../board-history.service';
import { AskWindowComponent } from './ask-window.component';
import { BoardAskService } from './board-ask.service';

/** The Ask AI windows of a board, and the buttons for the folded ones. */
@Component({
  selector: 'app-board-ask',
  standalone: true,
  imports: [AskWindowComponent, SvgIconComponent],
  templateUrl: './board-ask.component.html',
  styleUrl: './board-ask.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--right-offset.px]': 'rightOffset()' },
})
export class BoardAskComponent implements OnDestroy {
  /** Width of the panel on the right, if one is open. */
  readonly rightOffset = input(0);
  readonly ask = inject(BoardAskService);

  constructor(boardHistory: BoardHistoryService, snackBar: SnackBarService) {
    boardHistory.onContentKept = () =>
      snackBar.info('This note was edited since, so its text stays as it is');
  }

  ngOnDestroy(): void {
    this.ask.leaveBoard();
  }

  @HostListener('window:pagehide')
  onPageHide(): void {
    this.ask.saveNow();
  }
}
