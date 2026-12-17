import { expect, it } from 'vitest';
import { InterviewerChannel } from '@/lib/interviewer-channel';
import { applySmartTranscriptEvent, INITIAL_TRANSCRIPT_STATE, liveDraft } from '@/lib/question-gate';

const answer = 'I would use Redis to cache user profiles. How do we handle failures? We retry once.';
const mic = { paused: false, enrolled: false, votes: [], answers: [answer] };
const history = applySmartTranscriptEvent(INITIAL_TRANSCRIPT_STATE, {
  cumulativeTurnText: 'How would you improve performance?', turnComplete: true,
});

it('keeps read-aloud drafts and question-shaped answer text out of both live and finished captions', () => {
  const channel = new InterviewerChannel();
  for (const interimText of ['I', 'I would', 'I would use Redis to cache user profiles']) {
    expect(channel.update(history, { interimText }, mic).visible).toEqual(history);
  }
  const end = channel.update(history, { cumulativeTurnText: 'How do we handle failures?', turnComplete: true }, mic);
  expect(end.visible).toEqual(history);
  expect(end.reading).toBe(true);
  expect(end.turn?.speaker).toBe('ME');
  const followUp = 'Why would you use Redis to cache user profiles?';
  const next = channel.update(history, { interimText: followUp }, mic);
  expect(liveDraft(next.visible)).toBe(followUp);
  expect(channel.update(next.visible, { turnComplete: true }, mic).turn?.speaker).toBe('INTERVIEWER');
});

it('holds an uncertain voice, then hides the candidate even if the last few votes change', () => {
  const channel = new InterviewerChannel();
  const enrolled = { ...mic, enrolled: true };
  expect(channel.update(history, { interimText: 'What if' }, enrolled).visible).toEqual(history);
  const partial = channel.update(history, { interimText: 'What if it crashes?' },
    { ...enrolled, votes: ['ME', 'ME', 'INTERVIEWER'] });
  expect(partial.visible).toEqual(history);
  const end = channel.update(history, { turnComplete: true },
    { ...enrolled, votes: ['INTERVIEWER', 'INTERVIEWER', 'INTERVIEWER'] });
  expect(end.visible).toEqual(history);
  expect(end.turn?.speaker).toBe('ME');
  expect(end.reading).toBe(false);
});

it('recovers a growing follow-up after the first votes were from the candidate', () => {
  const channel = new InterviewerChannel();
  const partial = channel.update(history, { interimText: 'Why did' },
    { ...mic, enrolled: true, votes: ['ME', 'ME', 'INTERVIEWER'] });
  expect(partial.visible).toEqual(history);
  const next = channel.update(partial.visible, { cumulativeTurnText: 'Why did you choose Redis?' },
    { ...mic, enrolled: true, votes: Array(5).fill('INTERVIEWER') });
  expect(liveDraft(next.visible)).toBe('Why did you choose Redis?');
});

it('does not treat missing voice evidence as an interviewer when enrolled', () => {
  const end = new InterviewerChannel().update(history, { interimText: 'Explain this?', turnComplete: true },
    { ...mic, enrolled: true });
  expect(end.visible).toEqual(history);
  expect(end.turn?.speaker).toBe('UNKNOWN');
});

it('suppresses a paused turn through late finalization, then accepts the next question', () => {
  const channel = new InterviewerChannel();
  const partial = channel.update(history, { interimText: 'Explain Kafka' }, mic);
  expect(channel.update(partial.visible, {}, { ...mic, paused: true }).visible).toEqual(history);
  expect(channel.update(history, { turnComplete: true }, mic).turn?.speaker).toBe('ME');
  expect(channel.update(history, { interimText: 'Why?', turnComplete: true }, mic).turn?.speaker).toBe('INTERVIEWER');
});

it('passes isolated meeting audio through even when it quotes the answer', () => {
  const end = new InterviewerChannel().update(history, { cumulativeTurnText: answer, turnComplete: true });
  expect(end.visible.committedTurns.at(-1)).toMatchObject({ speaker: 'INTERVIEWER', text: answer });
});
