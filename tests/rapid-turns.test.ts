import { expect, it, vi } from 'vitest';
import { AnswerScheduler } from '@/lib/answer-scheduler';
import { shouldTriggerAnswer } from '@/lib/question-gate';

it.each(['Why?', 'How?', 'Time complexity?', 'In Java?', 'Any drawbacks?'])('handles %s', q => {
  expect(shouldTriggerAnswer(q)).toBe(true);
});

it('queues distinct turns and coalesces pending corrections', async () => {
  const queue = new AnswerScheduler();
  const calls: string[] = [];
  const send = (q: string) => queue.submit(q, async () => { calls.push(q); });
  const done = send('What is Redis?');
  queue.turn++;
  send('Why?');
  send('Why Redis?');
  queue.turn++;
  send('why redis');
  send('Any drawbacks?');
  expect(calls).toEqual(['What is Redis?']);
  await done;
  expect(calls).toEqual(['What is Redis?', 'Why Redis?', 'Any drawbacks?']);
});

it('manual override and stop cancel outstanding work', async () => {
  const queue = new AnswerScheduler();
  const pending = vi.fn();
  const aborted = vi.fn();
  const run = async (signal: AbortSignal) => { signal.addEventListener('abort', aborted); };
  const first = queue.submit('First', run);
  queue.turn++;
  queue.submit('Second', pending);
  const manual = queue.submit('Manual', run, true);
  queue.stop();
  await Promise.all([first, manual]);
  expect(aborted).toHaveBeenCalledTimes(2);
  expect(pending).not.toHaveBeenCalled();
});
