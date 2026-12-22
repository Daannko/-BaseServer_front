import { HttpClient } from '@angular/common/http';
import { Injectable, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { BoardNote } from '../board-note/board-note.data';

/** What the user wants to ask about: some notes, or a selection in one. */
export interface AskSubject {
  notes: BoardNote[];
  /** ProseMirror selection JSON in the first note, null for whole notes. */
  selection: object | null;
}

export interface AskPart {
  id: string;
  title?: string;
  text: string;
  before?: string;
  after?: string;
  focus?: string;
}

export interface AskReply {
  type: 'answer' | 'edit';
  message: string;
  edits: Array<{ id: string; text: string }>;
}

export interface AskRequest {
  instruction: string;
  parts: AskPart[];
  history: Array<{ instruction: string; reply: AskReply }>;
}

/** Ask AI about note text: opens the dialog and talks to the server. */
@Injectable({ providedIn: 'root' })
export class BoardAskService {
  /** What the dialog is open for, null while it is closed. */
  readonly subject = signal<AskSubject | null>(null);

  constructor(private http: HttpClient) {}

  open(notes: BoardNote[], selection: object | null = null): void {
    this.subject.set({ notes, selection });
  }

  close(): void {
    this.subject.set(null);
  }

  ask(request: AskRequest): Observable<AskReply> {
    return this.http.post<AskReply>(`${environment.apiUrl}/ai/notes/ask`, request);
  }
}
