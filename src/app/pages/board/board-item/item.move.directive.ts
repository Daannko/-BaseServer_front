import {
  Directive,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnDestroy,
  OnInit,
  Output,
} from '@angular/core';

export interface Position {
  x: number;
  y: number;
  /** When Shift-locked, the axis held constant ('y' = horizontal-only move,
   *  'x' = vertical-only move). Consumers use it to skip snapping that axis. */
  lockedAxis?: 'x' | 'y';
}

@Directive({
  selector: '[boardItemMove]',
  standalone: true,
})
export class ItemMoveDirective implements OnInit, OnDestroy {
  @Input({ required: true }) pos!: Position;
  @Input({ required: true }) zoom = 1;
  @Input() moveDisabled = false;

  @Output() posChange = new EventEmitter<Position>();
  @Output() moveStart = new EventEmitter<void>();
  @Output() moveEnd = new EventEmitter<void>();

  private cleanup: Array<() => void> = [];
  private didDrag = false;

  constructor(
    private hostRef: ElementRef<HTMLElement>,
    private zone: NgZone,
  ) {}

  ngOnDestroy(): void {
    this.cleanup.forEach((fn) => fn());
    this.cleanup = [];
  }
  ngOnInit(): void {
    const host = this.hostRef.nativeElement;
    host.style.touchAction = 'none';

    this.zone.runOutsideAngular(() => {
      const onPointerDown: EventListener = (ev: Event) => {
        const pev = ev as PointerEvent;
        // Only left mouse button (touch/pen usually report 0)
        if (typeof pev.button === 'number' && pev.button !== 0) return;
        if (this.moveDisabled) return;

        // Ensure the host stays rendered during drag (prevents ngIf virtualization glitches).
        this.zone.run(() => this.moveStart.emit());

        const startX = pev.clientX;
        const startY = pev.clientY;
        let lastX = pev.clientX;
        let lastY = pev.clientY;
        let currentX = this.pos.x;
        let currentY = this.pos.y;
        // World position at gesture start, used to lock an axis when Shift is held.
        const startPosX = this.pos.x;
        const startPosY = this.pos.y;
        const DRAG_THRESHOLD_PX = 4;

        let dragging = false;
        this.didDrag = false;
        let restoreSelect: (() => void) | null = null;
        const unblockSelect = blockSelectStart(host);

        // Keep receiving pointer events even if leaving the element.
        try {
          host.setPointerCapture(pev.pointerId);
        } catch {}

        const onMove: EventListener = (e: Event) => {
          const moveEv = e as PointerEvent;
          const rawDxFromStart = moveEv.clientX - startX;
          const rawDyFromStart = moveEv.clientY - startY;

          if (!dragging) {
            if (
              Math.abs(rawDxFromStart) < DRAG_THRESHOLD_PX &&
              Math.abs(rawDyFromStart) < DRAG_THRESHOLD_PX
            ) {
              return;
            }
            dragging = true;
            this.didDrag = true;
            restoreSelect = suppressTextSelection(host);
          } else {
            dropSelectionOutside(host);
          }

          moveEv.preventDefault();

          // Convert *incremental* screen delta to world delta using the CURRENT zoom.
          // This keeps movement correct even if the user zooms while dragging.
          const z = this.zoom || 1;
          const dxPx = moveEv.clientX - lastX;
          const dyPx = moveEv.clientY - lastY;
          lastX = moveEv.clientX;
          lastY = moveEv.clientY;

          currentX += dxPx / z;
          currentY += dyPx / z;

          let outX = currentX;
          let outY = currentY;

          // Shift = axis lock (Photoshop-style): move along one axis only.
          // Pick the dominant axis from total travel since the gesture start,
          // then snap the other coord back to where it started.
          let lockedAxis: 'x' | 'y' | undefined;
          if (moveEv.shiftKey) {
            if (Math.abs(rawDxFromStart) >= Math.abs(rawDyFromStart)) {
              outY = startPosY;
              lockedAxis = 'y';
            } else {
              outX = startPosX;
              lockedAxis = 'x';
            }
          }

          const next: Position = {
            x: Math.round(outX),
            y: Math.round(outY),
            lockedAxis,
          };

          // Emit inside Angular so bindings update.
          this.zone.run(() => this.posChange.emit(next));
        };

        const onUp: EventListener = () => {
          try {
            host.releasePointerCapture(pev.pointerId);
          } catch {}

          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          restoreSelect?.();
          unblockSelect();

          this.zone.run(() => this.moveEnd.emit());

          // Reset after the click event that follows pointerup.
          setTimeout(() => {
            this.didDrag = false;
          }, 0);
        };

        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp, { passive: true });
        // A cancelled pointer must also end the gesture, or selection stays blocked.
        window.addEventListener('pointercancel', onUp, { passive: true });
      };

      const onClickCapture: EventListener = (ev: Event) => {
        const mouseEv = ev as MouseEvent;
        // If it was a drag, swallow the click so you can still attach (click) handlers.
        if (!this.didDrag) return;
        mouseEv.preventDefault();
        mouseEv.stopPropagation();
        (mouseEv as any).stopImmediatePropagation?.();
      };

      host.addEventListener('pointerdown', onPointerDown);
      host.addEventListener('click', onClickCapture, true);

      this.cleanup.push(() =>
        host.removeEventListener('pointerdown', onPointerDown),
      );
      this.cleanup.push(() =>
        host.removeEventListener('click', onClickCapture, true),
      );
    });
  }
}

/** The pointerdown is not cancelled (other notes need its mousedown), so the
 *  browser starts a text selection and drags it across every note the pointer
 *  passes. From pointerdown until pointerup, block new selections unless they
 *  start in an editable field of the moved item; once the drag starts, drop
 *  any selection outside the moved item and turn selection off everywhere.
 *  A body-level
 *  `user-select: none` is not enough on its own: notes set `user-select: text`
 *  themselves, so the class below forces it with !important (styles.scss). A
 *  selection inside the moved item itself (an edited note) is left alone. */
function blockSelectStart(host: HTMLElement): () => void {
  const onSelectStart = (e: Event) => {
    const t = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
    if (t && host.contains(t) && t.closest('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
  };
  document.addEventListener('selectstart', onSelectStart, true);
  return () => document.removeEventListener('selectstart', onSelectStart, true);
}

function suppressTextSelection(host: HTMLElement): () => void {
  dropSelectionOutside(host);
  document.body.classList.add(DRAGGING_CLASS);
  return () => document.body.classList.remove(DRAGGING_CLASS);
}

function dropSelectionOutside(host: HTMLElement): void {
  const sel = window.getSelection();
  if (sel && sel.rangeCount && !sel.isCollapsed && !host.contains(sel.anchorNode)) {
    sel.removeAllRanges();
  }
}

const DRAGGING_CLASS = 'board-item-dragging';
