import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';
import { firstValueFrom, Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { SnackBarService } from '../../service/snackbar.service';
import type {
  FactCheckRequest,
  FactCheckResponse,
  QuizGenerateRequest,
  QuizGenerateResponse,
  QuizJobResponse,
  QuizProgress,
  QuizCodeIssue,
  QuizEvaluateRequest,
  QuizEvaluateOneOffRequest,
  QuizEvaluateResponse,
  QuizListQuery,
  QuizListResponse,
  QuizTagsResponse,
  QuizPatchRequest,
  Quiz,
  ChatRequest,
  ChatResponse,
  ChatSession,
  ChatSessionListResponse,
  ChatActionStatus,
} from './models/ai.model';

const QUIZ_POLL_MS = 2000;
const QUIZ_POLL_RETRIES = 5;
const QUIZ_WAIT_LIMIT_MS = 15 * 60 * 1000;
const QUIZ_CHECK_POLL_MS = 3000;

@Injectable({ providedIn: 'root' })
export class BoardAiService {
  private apiUrl = environment.apiUrl;

  constructor(
    private http: HttpClient,
    private snackBarService: SnackBarService,
  ) {}

  // ── Fact Check ────────────────────────────────────────────────────────────

  async factCheck(req: FactCheckRequest): Promise<FactCheckResponse | null> {
    try {
      return await firstValueFrom(
        this.http.post<FactCheckResponse>(`${this.apiUrl}/ai/fact-check`, req),
      );
    } catch (e: unknown) {
      this.handleError('fact-check', e);
      return null;
    }
  }

  // ── Quiz ──────────────────────────────────────────────────────────────────

  async generateQuiz(
    req: QuizGenerateRequest,
    onProgress: (progress: QuizProgress) => void,
  ): Promise<{ quiz: QuizGenerateResponse; codeIssues: Promise<QuizCodeIssue[]> } | null> {
    try {
      const job = await firstValueFrom(
        this.http.post<QuizJobResponse>(`${this.apiUrl}/ai/quiz/generate`, req),
      );
      const done = await this.waitForQuiz(job, onProgress);
      return done.quiz ? { quiz: done.quiz, codeIssues: this.waitForCodeCheck(done) } : null;
    } catch (e: unknown) {
      this.handleError('quiz generation', e);
      return null;
    }
  }

  /** The model can take minutes, so ask the server until the job is finished.
   *  A few failed polls in a row are tolerated: the job keeps running anyway. */
  private async waitForQuiz(
    job: QuizJobResponse,
    onProgress: (progress: QuizProgress) => void,
  ): Promise<QuizJobResponse> {
    const deadline = Date.now() + QUIZ_WAIT_LIMIT_MS;
    let failures = 0;
    while (job.status === 'RUNNING') {
      if (Date.now() > deadline) {
        throw new Error('Quiz is taking too long, look for it in the quiz list later');
      }
      await new Promise((resolve) => setTimeout(resolve, QUIZ_POLL_MS));
      try {
        job = await firstValueFrom(
          this.http.get<QuizJobResponse>(
            `${this.apiUrl}/ai/quiz/generate/${job.jobId}`,
          ),
        );
        failures = 0;
        if (job.progress) onProgress(job.progress);
      } catch (e: unknown) {
        // 404: the server restarted and forgot the job, waiting longer won't help.
        const gone = e instanceof HttpErrorResponse && e.status === 404;
        if (gone || ++failures >= QUIZ_POLL_RETRIES) {
          throw new Error('Lost track of the quiz, look for it in the quiz list');
        }
      }
    }
    if (job.status === 'FAILED') {
      throw new Error(job.message ?? 'Quiz generation failed');
    }
    return job;
  }

  /** The quiz is in the user's hands while its code runs, so this stays silent
   *  when it fails: the server still marks the stored quiz. */
  private async waitForCodeCheck(job: QuizJobResponse): Promise<QuizCodeIssue[]> {
    const deadline = Date.now() + QUIZ_WAIT_LIMIT_MS;
    let failures = 0;
    while (job.codeCheck && !job.codeCheck.done && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, QUIZ_CHECK_POLL_MS));
      try {
        job = await firstValueFrom(
          this.http.get<QuizJobResponse>(`${this.apiUrl}/ai/quiz/generate/${job.jobId}`),
        );
        failures = 0;
      } catch (e: unknown) {
        const gone = e instanceof HttpErrorResponse && e.status === 404;
        if (gone || ++failures >= QUIZ_POLL_RETRIES) return [];
      }
    }
    return job.codeCheck?.issues ?? [];
  }

  /** Evaluate a stored quiz (server holds the questions + answer keys). */
  async evaluateQuiz(
    quizId: string,
    req: QuizEvaluateRequest,
  ): Promise<QuizEvaluateResponse | null> {
    try {
      return await firstValueFrom(
        this.http.post<QuizEvaluateResponse>(
          `${this.apiUrl}/ai/quiz/${quizId}/evaluate`,
          req,
        ),
      );
    } catch (e: unknown) {
      this.handleError('quiz evaluation', e);
      return null;
    }
  }

  /** Evaluate a one-off (persist:false) quiz — send the questions back. */
  async evaluateQuizOneOff(
    req: QuizEvaluateOneOffRequest,
  ): Promise<QuizEvaluateResponse | null> {
    try {
      return await firstValueFrom(
        this.http.post<QuizEvaluateResponse>(
          `${this.apiUrl}/ai/quiz/evaluate`,
          req,
        ),
      );
    } catch (e: unknown) {
      this.handleError('quiz evaluation', e);
      return null;
    }
  }

  /** List stored quizzes. Reverse note→quiz lookup via `query.noteId`. */
  async listQuizzes(query: QuizListQuery = {}): Promise<QuizListResponse | null> {
    let params = new HttpParams();
    if (query.boardId) params = params.set('boardId', query.boardId);
    if (query.q) params = params.set('q', query.q);
    if (query.limit != null) params = params.set('limit', String(query.limit));
    if (query.offset != null) params = params.set('offset', String(query.offset));
    for (const n of query.noteId ?? []) params = params.append('noteId', n);
    for (const t of query.tag ?? []) params = params.append('tag', t);
    try {
      return await firstValueFrom(
        this.http.get<QuizListResponse>(`${this.apiUrl}/ai/quiz`, { params }),
      );
    } catch (e: unknown) {
      this.handleError('quiz list', e);
      return null;
    }
  }

  async getQuizTags(): Promise<QuizTagsResponse | null> {
    try {
      return await firstValueFrom(
        this.http.get<QuizTagsResponse>(`${this.apiUrl}/ai/quiz/tags`),
      );
    } catch (e: unknown) {
      this.handleError('quiz tags', e);
      return null;
    }
  }

  /** Fetch one quiz. `reveal` (owner only) includes answer keys + explanations. */
  async getQuiz(id: string, reveal = false): Promise<Quiz | null> {
    let params = new HttpParams();
    if (reveal) params = params.set('reveal', 'true');
    try {
      return await firstValueFrom(
        this.http.get<Quiz>(`${this.apiUrl}/ai/quiz/${id}`, { params }),
      );
    } catch (e: unknown) {
      this.handleError('quiz fetch', e);
      return null;
    }
  }

  /** Backfill per-option explanations for every closed question of a quiz.
   *  Sets `explainOptions=true`. Returns reveal-shape quiz (with explanations). */
  async explainQuizOptions(id: string): Promise<Quiz | null> {
    try {
      return await firstValueFrom(
        this.http.post<Quiz>(
          `${this.apiUrl}/ai/quiz/${id}/explain-options`,
          {},
        ),
      );
    } catch (e: unknown) {
      this.handleError('quiz explanation', e);
      return null;
    }
  }

  /** Backfill per-option explanations for a single question. 404 if unknown.
   *  Returns reveal-shape quiz (with explanations). */
  async explainQuizQuestionOptions(
    id: string,
    questionId: string,
  ): Promise<Quiz | null> {
    try {
      return await firstValueFrom(
        this.http.post<Quiz>(
          `${this.apiUrl}/ai/quiz/${id}/questions/${questionId}/explain-options`,
          {},
        ),
      );
    } catch (e: unknown) {
      this.handleError('quiz explanation', e);
      return null;
    }
  }

  async patchQuiz(id: string, req: QuizPatchRequest): Promise<Quiz | null> {
    try {
      return await firstValueFrom(
        this.http.patch<Quiz>(`${this.apiUrl}/ai/quiz/${id}`, req),
      );
    } catch (e: unknown) {
      this.handleError('quiz update', e);
      return null;
    }
  }

  async deleteQuiz(id: string): Promise<boolean> {
    try {
      await firstValueFrom(
        this.http.delete<void>(`${this.apiUrl}/ai/quiz/${id}`),
      );
      return true;
    } catch (e: unknown) {
      this.handleError('quiz delete', e);
      return false;
    }
  }

  // ── Chat ──────────────────────────────────────────────────────────────────

  /** Observable chat call — subscribe so the caller can cancel via unsubscribe
   *  (cancels the underlying HTTP request). Errors surface as `null`. */
  chat$(req: ChatRequest): Observable<ChatResponse | null> {
    return this.http.post<ChatResponse>(`${this.apiUrl}/ai/chat`, req).pipe(
      catchError((e: unknown) => {
        this.handleError('chat', e);
        return of(null);
      }),
    );
  }

  /** List saved chat sessions for a board (newest first, no messages). */
  async listChatSessions(
    boardId: string,
  ): Promise<ChatSessionListResponse | null> {
    const params = new HttpParams().set('boardId', boardId);
    try {
      return await firstValueFrom(
        this.http.get<ChatSessionListResponse>(`${this.apiUrl}/ai/chat/sessions`, {
          params,
        }),
      );
    } catch (e: unknown) {
      this.handleError('chat sessions', e);
      return null;
    }
  }

  /** Fetch one conversation with its full message history. */
  async getChatSession(id: string): Promise<ChatSession | null> {
    try {
      return await firstValueFrom(
        this.http.get<ChatSession>(`${this.apiUrl}/ai/chat/sessions/${id}`),
      );
    } catch (e: unknown) {
      this.handleError('chat session', e);
      return null;
    }
  }

  async deleteChatSession(id: string): Promise<boolean> {
    try {
      await firstValueFrom(
        this.http.delete<void>(`${this.apiUrl}/ai/chat/sessions/${id}`),
      );
      return true;
    } catch (e: unknown) {
      this.handleError('chat session delete', e);
      return false;
    }
  }

  /** Persist a single proposed-action's resolution (apply / reject / revert).
   *  Addressed by position in the stored conversation. Fire-and-forget. */
  async updateChatActionStatus(
    sessionId: string,
    messageIndex: number,
    actionIndex: number,
    status: ChatActionStatus,
  ): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch<void>(
          `${this.apiUrl}/ai/chat/sessions/${sessionId}/action-status`,
          { messageIndex, actionIndex, status },
        ),
      );
    } catch {
      // Non-fatal — the UI already reflects the change locally.
    }
  }

  private handleError(op: string, e: unknown): void {
    if (e instanceof HttpErrorResponse) {
      if (e.status === 429) {
        this.snackBarService.error('AI is busy — try again in a moment');
      } else if (e.status === 503 || e.status === 500) {
        this.snackBarService.error('AI is unavailable — try again later');
      } else if (e.status === 404) {
        this.snackBarService.error('Quiz not found');
      } else {
        this.snackBarService.error(`AI ${op} failed (${e.status})`);
      }
    } else {
      const msg = e instanceof Error ? e.message : String(e);
      this.snackBarService.error(msg || `AI ${op} failed`);
    }
  }
}
