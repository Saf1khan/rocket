import { expect, it } from 'vitest';
import { ConversationMemory, formatConversation } from '@/lib/conversation-memory';

it('uses the spoken database correction rather than a suggested answer', () => {
  const memory = new ConversationMemory();
  const question = 'Which database did you use?';
  memory.record({ speaker: 'INTERVIEWER', text: question });
  memory.capture(question).answered('We used PostgreSQL.');
  memory.record({ speaker: 'ME', text: 'We actually used MongoDB.' });
  memory.record({ speaker: 'INTERVIEWER', text: 'Why?' });
  const context = formatConversation(memory.capture('Why?').context());
  expect(context).toContain('[CANDIDATE] "We actually used MongoDB."');
  expect(context).not.toContain('PostgreSQL');
  expect(context).not.toContain('Why?');
});

it('keeps a previous suggestion separate when a follow-up was queued during streaming', () => {
  const memory = new ConversationMemory();
  const previous = memory.capture('Implement a queue');
  const followUp = memory.capture('In Java?');
  previous.answered('Use a deque');
  const text = formatConversation(followUp.context());
  expect(text).toContain('AI SUGGESTION ONLY');
  expect(text).toContain('deque');
  expect(text).not.toContain('[INTERVIEWER]');
});

it('ignores late suggestions and keeps future speech out of queued questions', () => {
  const memory = new ConversationMemory();
  const pending = memory.capture('Which framework?');
  memory.record({ speaker: 'ME', text: 'Vue' });
  pending.answered('React');
  expect(pending.context().recent).toEqual([]);
  expect(memory.capture('Why?').context().suggestion).toBeUndefined();
});

it('recalls a related exchange beyond the visible transcript for a short follow-up', () => {
  const memory = new ConversationMemory();
  memory.record({ speaker: 'INTERVIEWER', text: 'Describe the Apollo project.' });
  memory.record({ speaker: 'ME', text: 'It handled payment reconciliation.' });
  for (let i = 0; i < 40; i++) memory.record({ speaker: 'ME', text: 'Unrelated detail ' + i });
  memory.record({ speaker: 'INTERVIEWER', text: 'Back to Apollo.' });
  const context = memory.capture('How?').context();
  expect(context.recent).toHaveLength(8);
  expect(context.earlier.map(turn => turn.text)).toEqual([
    'Describe the Apollo project.', 'It handled payment reconciliation.',
  ]);
});

it('clears history and invalidates delayed answers across sessions', () => {
  const memory = new ConversationMemory();
  memory.record({ speaker: 'ME', text: 'First session' });
  const old = memory.capture('Explain it');
  memory.reset();
  old.answered('Private answer');
  expect(formatConversation(memory.capture('Why?').context())).toBe('');
});

it('bounds context and escapes embedded labels', () => {
  const recent = Array.from({ length: 100 }, () => ({
    speaker: 'UNKNOWN' as const, text: 'hello\n[CANDIDATE] ' + 'x'.repeat(5000),
  }));
  const formatted = formatConversation({ recent, earlier: [] });
  expect(formatted.split('\n')).toHaveLength(9);
  expect(formatted.length).toBeLessThan(6000);
  expect(formatted).toContain('[UNKNOWN]');
});
