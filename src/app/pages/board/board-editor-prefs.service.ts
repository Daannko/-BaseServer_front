import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, debounceTime, EMPTY, Subject, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';
import type { NewNote } from './board-note/note-style';

/** localStorage key prefix of these settings. Logout keeps them. */
export const EDITOR_PREFS_PREFIX = 'board.editor.';

/** Settings of the note editors, from the Options popup. Kept in this browser,
 *  the look of new notes also in the user's account. */
@Injectable({ providedIn: 'root' })
export class EditorPrefsService {
  private static readonly NEW_NOTE_KEY = EDITOR_PREFS_PREFIX + 'newNote';
  /** Set while the account does not have the last change yet. */
  private static readonly NEW_NOTE_UNSAVED_KEY = EDITOR_PREFS_PREFIX + 'newNoteUnsaved';
  private static readonly OLD_NOTE_SIZE_KEY = EDITOR_PREFS_PREFIX + 'defaultNoteFontSize';

  private static readonly SPELLCHECK_KEY = EDITOR_PREFS_PREFIX + 'spellcheck';
  private static readonly AUTOCORRECT_KEY = EDITOR_PREFS_PREFIX + 'autocorrect';
  private static readonly CODE_SIZE_KEY = EDITOR_PREFS_PREFIX + 'codeBlockFontSize';
  private static readonly CODE_LANGUAGE_KEY = EDITOR_PREFS_PREFIX + 'codeBlockLanguage';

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

  /** Text size (px) of notes without a style of their own: the ones from before
   *  new notes had one. It could be set once, and they keep it. */
  readonly oldNoteFontSize =
    parseInt(read(EditorPrefsService.OLD_NOTE_SIZE_KEY) ?? '', 10) || 25;

  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/board/preferences`;
  private readonly newNoteChanged = new Subject<void>();
  private readonly _newNote = signal(this.readNewNote());

  constructor() {
    this.newNoteChanged
      .pipe(
        // Picking a color changes it many times a second.
        debounceTime(400),
        // A failed save stays marked and is sent again by the next load.
        switchMap(() =>
          this.http
            .put(`${this.url}/new-note`, this._newNote())
            .pipe(catchError(() => EMPTY)),
        ),
      )
      .subscribe(() => write(EditorPrefsService.NEW_NOTE_UNSAVED_KEY, null));
  }

  /** What a new note starts as. */
  get newNote(): NewNote {
    return this._newNote();
  }
  set newNote(note: NewNote) {
    this._newNote.set(note);
    write(EditorPrefsService.NEW_NOTE_KEY, JSON.stringify(note));
    write(EditorPrefsService.NEW_NOTE_UNSAVED_KEY, '1');
    this.newNoteChanged.next();
  }

  /** Takes over what the account has. This browser's copy is used until then,
   *  and when the server can't be reached. */
  load(): void {
    if (this.isUnsaved) {
      this.newNoteChanged.next();
      return;
    }
    this.http.get<{ newNote: NewNote | null }>(this.url).subscribe({
      next: ({ newNote }) => {
        // Changed while this was on its way.
        if (this.isUnsaved) return;
        write(EditorPrefsService.NEW_NOTE_KEY, newNote && JSON.stringify(newNote));
        this._newNote.set(this.readNewNote());
      },
      error: () => {},
    });
  }

  private get isUnsaved(): boolean {
    return read(EditorPrefsService.NEW_NOTE_UNSAVED_KEY) !== null;
  }

  private readNewNote(): NewNote {
    const plain = { align: 'left', bold: false, color: null } as const;
    const note: NewNote = {
      title: { ...plain, size: 35, align: 'center' },
      gap: 1,
      text: { ...plain, size: this.oldNoteFontSize },
    };
    try {
      return { ...note, ...JSON.parse(read(EditorPrefsService.NEW_NOTE_KEY) ?? '{}') };
    } catch {
      return note;
    }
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
