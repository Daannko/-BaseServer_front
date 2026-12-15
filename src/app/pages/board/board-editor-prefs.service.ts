import { Injectable } from '@angular/core';

/**
 * Editor preferences shared across every note/section editor (root singleton,
 * so the value survives switching between elements and full reloads).
 *
 * `lastFontSize` is the font size the user last applied anywhere. New empty
 * elements and freshly-emptied ones default to it — instead of a size-derived
 * value — so the size you were just working in carries over to the next item.
 */
@Injectable({ providedIn: 'root' })
export class EditorPrefsService {
  private static readonly KEY = 'board.editor.lastFontSize';
  /** Fallback before the user has set any size (matches the old base note size). */
  static readonly DEFAULT_FONT_SIZE = 25;

  private static readonly DEFAULT_KEY = 'board.editor.defaultNoteFontSize';

  private static readonly SPELLCHECK_KEY = 'board.editor.spellcheck';
  private static readonly AUTOCORRECT_KEY = 'board.editor.autocorrect';
  private static readonly CODE_SIZE_KEY = 'board.editor.codeBlockFontSize';
  private static readonly CODE_LANGUAGE_KEY = 'board.editor.codeBlockLanguage';

  private _spellcheck = read(EditorPrefsService.SPELLCHECK_KEY) === '1';
  private _autocorrect = read(EditorPrefsService.AUTOCORRECT_KEY) === '1';
  private _codeBlockFontSize = parseInt(read(EditorPrefsService.CODE_SIZE_KEY) ?? '', 10) || null;
  private _codeBlockLanguage = read(EditorPrefsService.CODE_LANGUAGE_KEY);

  /** Underline misspelled words in notes, with the browser's own dictionaries. */
  get spellcheck(): boolean {
    return this._spellcheck;
  }
  set spellcheck(on: boolean) {
    this._spellcheck = on;
    write(EditorPrefsService.SPELLCHECK_KEY, on ? '1' : null);
  }

  /** Fix common typos while typing in notes. */
  get autocorrect(): boolean {
    return this._autocorrect;
  }
  set autocorrect(on: boolean) {
    this._autocorrect = on;
    write(EditorPrefsService.AUTOCORRECT_KEY, on ? '1' : null);
  }

  /** Text size (px) of new code blocks; null = same as the text around them. */
  get codeBlockFontSize(): number | null {
    return this._codeBlockFontSize;
  }
  set codeBlockFontSize(px: number | null) {
    this._codeBlockFontSize = px && px > 0 ? Math.round(px) : null;
    write(EditorPrefsService.CODE_SIZE_KEY, this._codeBlockFontSize?.toString() ?? null);
  }

  /** Language of new code blocks; null = plain text. */
  get codeBlockLanguage(): string | null {
    return this._codeBlockLanguage;
  }
  set codeBlockLanguage(language: string | null) {
    this._codeBlockLanguage = language || null;
    write(EditorPrefsService.CODE_LANGUAGE_KEY, this._codeBlockLanguage);
  }

  private _lastFontSize = this.load();
  private _defaultNoteFontSize = this.loadDefault();

  /** Base font size (px) for a note's text that carries no explicit size mark —
   *  i.e. new notes / fresh lines. User-configurable (Options popup). */
  get defaultNoteFontSize(): number {
    return this._defaultNoteFontSize;
  }

  set defaultNoteFontSize(px: number) {
    if (!Number.isFinite(px) || px <= 0) return;
    this._defaultNoteFontSize = Math.round(px);
    try {
      localStorage.setItem(
        EditorPrefsService.DEFAULT_KEY,
        String(this._defaultNoteFontSize),
      );
    } catch {}
  }

  private loadDefault(): number {
    try {
      const raw = localStorage.getItem(EditorPrefsService.DEFAULT_KEY);
      const px = raw ? parseInt(raw, 10) : NaN;
      if (Number.isFinite(px) && px > 0) return px;
    } catch {}
    return EditorPrefsService.DEFAULT_FONT_SIZE;
  }

  /** Last font size (px) applied by the user, anywhere. */
  get lastFontSize(): number {
    return this._lastFontSize;
  }

  set lastFontSize(px: number) {
    if (!Number.isFinite(px) || px <= 0) return;
    this._lastFontSize = Math.round(px);
    try {
      localStorage.setItem(EditorPrefsService.KEY, String(this._lastFontSize));
    } catch {}
  }

  private load(): number {
    try {
      const raw = localStorage.getItem(EditorPrefsService.KEY);
      const px = raw ? parseInt(raw, 10) : NaN;
      if (Number.isFinite(px) && px > 0) return px;
    } catch {}
    return EditorPrefsService.DEFAULT_FONT_SIZE;
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** null removes the setting. */
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}
