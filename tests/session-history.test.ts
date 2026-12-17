import { expect, it } from 'vitest';
import { duration, reviewText, SessionRecorder } from '@/lib/session-history';
import type { TranscriptTurn } from '@/lib/question-gate';

const session = { id: 'demo', company: 'Example', role: 'Developer' };
const turn: TranscriptTurn = { id: 'one', timestamp: 100, speaker: 'INTERVIEWER', text: 'Explain caching.' };
const answer = { timestamp: 101, question: 'Explain caching.', answer: 'My private suggestion' };

it('skips unused launches and excludes setup, pauses and reconnects from listening time', () => {
  const recorder = new SessionRecorder();
  expect(recorder.finish(session)).toBeNull();
  recorder.listening(true, 0);
  recorder.listening(true, 500);
  recorder.listening(false, 1000);
  recorder.listening(false, 2000);
  recorder.listening(true, 3000);
  expect(recorder.finish(session, 63000)?.listeningMs).toBe(61000);
  expect(duration(61000)).toBe('1:01');
});

it('saves only summary data unless explicitly enabled', () => {
  const recorder = new SessionRecorder();
  recorder.recordTurn(turn);
  recorder.recordAnswer(answer);
  const review = recorder.finish(session)!;
  expect(review.text).toBeUndefined();
  expect(JSON.stringify(review)).not.toContain(turn.text);
  expect(reviewText(review)).not.toContain(answer.answer);
});

it('counts candidate speech, filler, follow-ups and revisions separately', () => {
  const recorder = new SessionRecorder();
  recorder.recordTurn(turn);
  recorder.recordTurn({ ...turn, text: 'Okay.' });
  recorder.recordTurn({ ...turn, speaker: 'ME', text: 'Why would I?' });
  recorder.recordTurn({ ...turn, text: 'Why?' });
  recorder.recordAnswer(answer);
  recorder.recordAnswer({ ...answer, answerType: 'Shorter' });
  recorder.recordAnswer({ ...answer, answerType: 'Code' });
  expect(recorder.finish(session)).toMatchObject({
    candidateWords: 3, interviewerWords: 4, questions: 2, answers: 3,
    categories: { Technical: 1, 'Follow-up': 1 },
  });
});

it('does not restore deleted or pre-consent speech when enabling again', () => {
  const recorder = new SessionRecorder();
  recorder.recordTurn(turn);
  recorder.setRetention(true);
  recorder.recordAnswer(answer);
  recorder.setRetention(false);
  recorder.setRetention(true);
  recorder.recordTurn({ ...turn, text: 'Compare queues and stacks.' });
  const review = recorder.finish(session)!;
  expect(review.text?.partial).toBe(true);
  expect(reviewText(review)).toContain('Compare queues and stacks.');
  expect(reviewText(review)).not.toContain(turn.text);
  expect(reviewText(review)).not.toContain(answer.answer);
});

it('keeps long reviews independent of the live history and omits extra card data', () => {
  const recorder = new SessionRecorder();
  recorder.setRetention(true);
  const card = { ...answer, imageBase64: 'not-retained' };
  for (let i = 0; i < 50; i++) {
    recorder.recordTurn({ ...turn, timestamp: i });
    recorder.recordAnswer(card);
  }
  const review = recorder.finish(session)!;
  expect(review.text?.turns).toHaveLength(50);
  expect(review.text?.suggestions).toHaveLength(50);
  expect(JSON.stringify(review)).not.toContain('not-retained');
  expect(reviewText(review)).toContain('AI suggestions');
});
