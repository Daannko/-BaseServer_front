import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { EDITOR_PREFS_PREFIX, EditorPrefsService } from './board-editor-prefs.service';
import type { NewNote } from './board-note/note-style';

describe('EditorPrefsService, look of new notes', () => {
  const url = `${environment.apiUrl}/board/preferences`;
  const line = { size: 20, align: 'left', bold: false, color: null } as const;
  const look: NewNote = { title: { ...line, size: 50 }, gap: 3, text: line };
  let http: HttpTestingController;

  /** The service as after opening the app. */
  const open = (): EditorPrefsService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(EditorPrefsService);
  };
  const clear = () =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith(EDITOR_PREFS_PREFIX))
      .forEach((key) => localStorage.removeItem(key));

  beforeEach(clear);
  afterEach(() => {
    http.verify();
    clear();
  });

  it('takes the one from the account in a browser without one, and keeps it', () => {
    const prefs = open();
    expect(prefs.newNote.title.size).toBe(35);
    prefs.load();
    http.expectOne(url).flush({ newNote: look });
    expect(prefs.newNote).toEqual(look);
    expect(open().newNote).toEqual(look);
  });

  it('starts as usual when the account has none', () => {
    const prefs = open();
    prefs.load();
    http.expectOne(url).flush({ newNote: null });
    expect(prefs.newNote.title.size).toBe(35);
  });

  it('saves quick changes once, with the last value', fakeAsync(() => {
    const prefs = open();
    prefs.newNote = { ...look, gap: 1 };
    prefs.newNote = look;
    tick(400);
    const request = http.expectOne(`${url}/new-note`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(look);
    request.flush(null);

    prefs.load();
    http.expectOne(url).flush({ newNote: look });
  }));

  it('sends a change that could not be saved again, and does not lose it', fakeAsync(() => {
    let prefs = open();
    prefs.newNote = look;
    tick(400);
    http.expectOne(`${url}/new-note`).error(new ProgressEvent('error'));

    prefs = open();
    prefs.load();
    tick(400);
    http.expectOne(`${url}/new-note`).flush(null);
    expect(prefs.newNote).toEqual(look);
  }));

  it('keeps a change made while loading', fakeAsync(() => {
    const prefs = open();
    prefs.load();
    const loading = http.expectOne(url);
    prefs.newNote = look;
    loading.flush({ newNote: { ...look, gap: 0 } });
    expect(prefs.newNote).toEqual(look);
    tick(400);
    http.expectOne(`${url}/new-note`).flush(null);
  }));

  it("keeps this browser's copy when the server can't be reached", () => {
    localStorage.setItem(EDITOR_PREFS_PREFIX + 'newNote', JSON.stringify(look));
    const prefs = open();
    prefs.load();
    http.expectOne(url).error(new ProgressEvent('error'));
    expect(prefs.newNote).toEqual(look);
  });
});
