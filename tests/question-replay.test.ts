import { expect, it, vi } from 'vitest';
import { QuestionDetector } from '@/lib/question-gate';
import { AnswerScheduler } from '@/lib/answer-scheduler';

it.each([
  'That makes sense and we can move on now.',
  'Our team uses Redis to scale the application.',
  'I can explain how we handled that migration.',
  'Can you hear me?',
  'How would you design a',
  'What is the difference between SQL and',
])('waits on statements or incomplete prompts: %s', text => {
  expect(new QuestionDetector().detect(text, true).question).toBe('');
});

it.each(['Explain caching', 'Why?', 'What about failures?', 'In Java?', 'Now implement it in Python'])(
  'detects %s', text => {
    expect(new QuestionDetector().detect(text, true).question).toBe(text);
  }
);

it('joins split prompts without consuming the prefix on preview', () => {
  const detector = new QuestionDetector();
  detector.detect('How would you', true, 0);
  expect(detector.detect('design a', false, 500).question).toBe('');
  expect(detector.detect('design a cache?', true, 900).question).toBe('How would you design a cache?');
  detector.detect('Tell me about', true, 1000);
  expect(detector.detect('your last project', true, 7000).question).toBe('');
});

it('extracts the replacement and discards the original question', () => {
  const detector = new QuestionDetector();
  expect(detector.detect('Explain Redis. Scratch that. Explain Kafka.', true))
    .toEqual({ interrupt: true, question: 'Explain Kafka.' });
  expect(detector.detect('Actually, let me rephrase that.', true))
    .toEqual({ interrupt: true, question: '' });
});

it('replaces streaming drafts, preserves distinct follow-ups and protects manual work', async () => {
  const queue = new AnswerScheduler();
  const aborted = vi.fn();
  const stream = async (signal: AbortSignal) => { signal.addEventListener('abort', aborted); };
  const draft = queue.submit('Explain SQL', stream);
  const final = queue.submit('Explain SQL joins', stream);
  expect(aborted).toHaveBeenCalledTimes(1);
  queue.turn++;
  const queued = vi.fn();
  queue.submit('Why?', queued);
  await Promise.all([draft, final]);
  expect(queued).toHaveBeenCalledOnce();
  const manual = queue.submit('Manual', stream, true);
  expect(queue.interrupt(true)).toBe(false);
  await manual;
  expect(aborted).toHaveBeenCalledTimes(1);
});

it('cancels the last automatic answer when the interviewer retracts it', async () => {
  const queue = new AnswerScheduler();
  const aborted = vi.fn();
  const done = queue.submit('Explain SQL', async signal => { signal.addEventListener('abort', aborted); });
  queue.turn++;
  expect(queue.interrupt(true)).toBe(true);
  await done;
  expect(aborted).toHaveBeenCalledOnce();
});
