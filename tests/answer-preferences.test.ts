import { expect, it } from 'vitest';
import { answerBudget, lengths, resolvePreferences, tones, type SpeakingStyle } from '@/lib/answer-preferences';
import { buildTeleprompterSystemPrompt } from '@/lib/prompts';
import { selectStrategy } from '@/lib/answer-strategy';

const base = { resume: '', jobDescription: '' };

it('preserves legacy sessions and ignores invalid preference values', () => {
  expect(resolvePreferences('detailed', undefined)).toEqual({
    responseStyle: 'detailed', speakingStyle: 'natural',
  });
  expect(resolvePreferences('__proto__', 'constructor')).toEqual({
    responseStyle: 'concise', speakingStyle: 'natural',
  });
});

it.each(Object.keys(tones) as SpeakingStyle[])('applies %s independently of length', speakingStyle => {
  for (const [length, option] of Object.entries(lengths)) {
    const prompt = buildTeleprompterSystemPrompt({ ...base, ...resolvePreferences(length, speakingStyle) });
    expect(prompt).toContain(tones[speakingStyle].instruction);
    expect(prompt).toContain(option.words + ' words');
    expect(prompt).toContain('Never invent');
  }
});

it('reserves code space even for short spoken answers', () => {
  const code = selectStrategy('Implement a queue');
  const explanation = selectStrategy('Explain queues');
  expect(answerBudget(code, 'short')).toBeGreaterThan(answerBudget(explanation, 'short'));
  expect(answerBudget(explanation, 'short')).toBeLessThan(answerBudget(explanation, 'balanced'));
});

it('keeps follow-ups short without forcing a minimum word count', () => {
  const strategy = selectStrategy('Why?');
  const prompt = buildTeleprompterSystemPrompt({ ...base, strategy, responseStyle: 'detailed' });
  expect(prompt).toContain('3–5 sentences');
  expect(prompt).not.toContain('100–180');
});
