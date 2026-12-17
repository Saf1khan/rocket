import { selectStrategy } from './answer-strategy';
import { QuestionDetector, type TranscriptTurn } from './question-gate';
import type { InterviewSession } from './sessions';
import { averageScores, criteria, feedbackText, type Round, type Scores } from './mock-interview';

export type SavedAnswer = {
  timestamp: number;
  question: string;
  answer: string;
  answerType?: string;
};

export type SessionReview = {
  id: string;
  sessionId: string;
  company: string;
  role: string;
  endedAt: number;
  listeningMs: number;
  questions: number;
  categories: Record<string, number>;
  candidateWords: number;
  interviewerWords: number;
  answers: number;
  mock?: { scores: Scores; completed: number };
  text?: { turns: TranscriptTurn[]; suggestions: SavedAnswer[]; partial: boolean };
};

// Counts come from completed speech, independently of answer generation and the UI's history limit.
export class SessionRecorder {
  private detector = new QuestionDetector();
  private since?: number;
  private listeningMs = 0;
  private categories: Record<string, number> = {};
  private questions = 0;
  private candidateWords = 0;
  private interviewerWords = 0;
  private answers = 0;
  private ratings: Scores[] = [];
  private text?: SessionReview['text'];

  setRetention(enabled: boolean) {
    if (!enabled) this.text = undefined;
    else this.text ??= {
      turns: [], suggestions: [],
      partial: Boolean(this.candidateWords || this.interviewerWords || this.answers),
    };
  }

  listening(active: boolean, now = Date.now()) {
    if (active) this.since ??= now;
    else if (this.since !== undefined) {
      this.listeningMs += Math.max(0, now - this.since);
      this.since = undefined;
      this.detector.reset();
    }
  }

  recordRound(round: Round, timestamp = Date.now()) {
    const id = String(this.ratings.length);
    this.ratings.push(round.scores);
    this.recordTurn({ id: 'q' + id, text: round.question, speaker: 'INTERVIEWER', timestamp }, true);
    this.recordTurn({ id: 'a' + id, text: round.answer, speaker: 'ME', timestamp });
    this.recordAnswer({ timestamp, question: round.question, answer: feedbackText(round), answerType: 'Coaching' });
  }

  recordTurn(turn: TranscriptTurn, prompted = false) {
    this.text?.turns.push(turn);
    const count = turn.text.trim().split(/\s+/).filter(Boolean).length;
    if (turn.speaker === 'ME') this.candidateWords += count;
    if (turn.speaker !== 'INTERVIEWER') return;
    this.interviewerWords += count;
    const question = prompted ? turn.text : this.detector.detect(turn.text, true, turn.timestamp).question;
    if (!question) return;
    const strategy = selectStrategy(question);
    const label = strategy.followUp ? 'Follow-up' : strategy.kind;
    this.categories[label] = (this.categories[label] ?? 0) + 1;
    this.questions++;
  }

  recordAnswer({ timestamp, question, answer, answerType }: SavedAnswer) {
    this.answers++;
    this.text?.suggestions.push({ timestamp, question, answer, answerType });
  }

  finish(session: Pick<InterviewSession, 'id' | 'company' | 'role'>, endedAt = Date.now()): SessionReview | null {
    this.listening(false, endedAt);
    if (!this.listeningMs && !this.answers && !this.interviewerWords && !this.candidateWords) return null;
    return {
      id: crypto.randomUUID(), sessionId: session.id, company: session.company, role: session.role,
      endedAt, listeningMs: this.listeningMs, questions: this.questions, categories: this.categories,
      answers: this.answers, candidateWords: this.candidateWords, interviewerWords: this.interviewerWords,
      text: this.text,
      mock: this.ratings.length ? { scores: averageScores(this.ratings), completed: this.ratings.length } : undefined,
    };
  }
}

export function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function reviewText(review: SessionReview) {
  const lines = [
    review.company + ' · ' + review.role, new Date(review.endedAt).toLocaleString(),
    'Listening ' + duration(review.listeningMs), 'Detected questions ' + review.questions,
    (review.mock ? 'Scored answers ' + review.mock.completed : 'AI answers ' + review.answers), 'Candidate words ' + review.candidateWords,
    'Interviewer words ' + review.interviewerWords,
    ...Object.entries(review.categories).map(([name, count]) => name + ' ' + count),
  ];
  if (review.mock) {
    const { scores } = review.mock;
    lines.push('AI practice scores', ...criteria.map(key => key + ' ' + scores[key] + '/5'));
  }
  if (review.text) {
    lines.push('', review.text.partial ? 'Partial transcript' : 'Transcript');
    for (const turn of review.text.turns) {
      lines.push(new Date(turn.timestamp).toLocaleTimeString() + ' [' + turn.speaker + '] ' + turn.text);
    }
    lines.push('', review.mock ? 'Coaching feedback' : 'AI suggestions');
    for (const item of review.text.suggestions) lines.push('', item.question, item.answer);
  }
  return lines.join('\n');
}

// Local history never enters the cloud workspace, guest import, or account backup.
function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('rocket_history', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('reviews', { keyPath: ['owner', 'id'] });
      store.createIndex('owner', 'owner');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('reviews', mode);
        const request = operation(tx.objectStore('reviews'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export const historyStore = {
  save: (owner: string, review: SessionReview) =>
    transaction('readwrite', store => store.put({ owner, id: review.id, review })),
  remove: (owner: string, id: string) =>
    transaction('readwrite', store => store.delete([owner, id])),
  async list(owner: string): Promise<SessionReview[]> {
    const rows = await transaction('readonly', store => store.index('owner').getAll(owner));
    return rows.map(row => row.review as SessionReview).sort((a, b) => b.endedAt - a.endedAt);
  },
};
