import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  Output,
  ViewChild,
} from '@angular/core';
import { SvgIconComponent } from '../../../helpers/svg-icon/svg-icon.component';

export type ContextMenuItem = {
  id?: string;
  label: string;
  /** Name of an app-svg-icon. */
  icon?: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  /** Draws a line above the item. */
  separator?: boolean;
  /** Set on on/off items: true shows a check mark. */
  checked?: boolean;
  /** Opens as a submenu (one level). */
  children?: ContextMenuItem[];
  /** What the item does, for menus opened through BoardMainService.openMenu. */
  action?: () => void;
};

/** Space kept between a menu and the edge of the window. */
const EDGE = 8;

@Component({
  selector: 'app-context-menu',
  standalone: true,
  imports: [CommonModule, SvgIconComponent],
  templateUrl: './context-menu.component.html',
  styleUrls: ['./context-menu.component.css'],
})
export class ContextMenuComponent implements OnDestroy {
  @Input() visible = false;
  @Input() x = 0;
  @Input() y = 0;
  @Input() items: ContextMenuItem[] = [];

  @Output() closed = new EventEmitter<void>();
  @Output() itemSelected = new EventEmitter<ContextMenuItem>();

  openItem: ContextMenuItem | null = null;

  private menuEl?: HTMLElement;

  /** Puts a menu that just appeared at the pointer, moved in from the window
   *  edges so all of it can be reached. Angular calls this again when a submenu
   *  opens, hence the check. */
  @ViewChild('menu') set menu(ref: ElementRef<HTMLElement> | undefined) {
    const el = ref?.nativeElement;
    if (el === this.menuEl) return;
    this.menuEl = el;
    if (!el) return;
    el.style.left = `${Math.max(EDGE, Math.min(this.x, window.innerWidth - el.offsetWidth - EDGE))}px`;
    el.style.top = `${Math.max(EDGE, Math.min(this.y, window.innerHeight - el.offsetHeight - EDGE))}px`;
  }

  /** Beside its item, on the left when the right has no room. */
  @ViewChild('submenu') set submenu(ref: ElementRef<HTMLElement> | undefined) {
    if (!ref) return;
    const el = ref.nativeElement;
    const row = el.parentElement!.getBoundingClientRect();
    if (row.right + el.offsetWidth + EDGE > window.innerWidth) {
      el.style.left = 'auto';
      el.style.right = '100%';
    }
    const overflow = row.top + el.offsetHeight + EDGE - window.innerHeight;
    if (overflow > 0) el.style.top = `${-overflow}px`;
  }

  private hoverTimer?: ReturnType<typeof setTimeout>;

  /** Opens the submenu of a hovered item. An open one stays a moment longer, so
   *  the mouse can cut across other items on its way there. */
  onRowEnter(item: ContextMenuItem) {
    clearTimeout(this.hoverTimer);
    if (item === this.openItem) return;
    const next = item.children && !item.disabled ? item : null;
    if (!this.openItem) {
      this.openItem = next;
      return;
    }
    this.hoverTimer = setTimeout(() => (this.openItem = next), 200);
  }

  ngOnDestroy() {
    clearTimeout(this.hoverTimer);
  }

  private reset() {
    clearTimeout(this.hoverTimer);
    this.openItem = null;
  }

  @HostListener('document:keydown.escape')
  close() {
    if (!this.visible) return;
    this.reset();
    this.closed.emit();
  }

  onItemClick(item: ContextMenuItem) {
    if (item.disabled) return;
    if (item.children) {
      clearTimeout(this.hoverTimer);
      this.openItem = item;
      return;
    }
    this.reset();
    this.itemSelected.emit(item);
  }

  trackByLabel(_index: number, item: ContextMenuItem) {
    return item.id ?? item.label;
  }
}
