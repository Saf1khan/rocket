import { expect, it, vi } from 'vitest';
import { selectStrategy, strategyInstruction } from '@/lib/answer-strategy';
import { shouldTriggerAnswer } from '@/lib/question-gate';
import { POST } from '@/app/api/answer/route';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class { models = { generateContentStream: generate }; },
}));

it.each([
  ['Tell me about yourself', 'Introduction'],
  ['Walk us through your CV', 'Introduction'],
  ['Tell me about a time you disagreed with your manager', 'Behavioral'],
  ['How do you handle conflict?', 'Behavioral'],
  ['Describe your most recent project', 'Project'],
  ['Why should we hire you?', 'HR'],
  ['What are your salary expectations?', 'HR'],
  ['Write a SQL query for the second highest salary', 'Coding'],
  ['What is inheritance in Java?', 'Technical'],
  ['Compare SQL and NoSQL', 'Technical'],
  ['Now implement it in Java', 'Coding'],
  ['In C++?', 'Coding'],
  ['Design a rate limiter', 'System design'],
  ['How would you design a distributed cache?', 'System design'],
  ['How would you design an LRU cache?', 'Coding'],
  ['Debug this function', 'Coding'],
  ['What next?', 'General'],
])('routes %s to %s', (question, kind) => {
  expect(shouldTriggerAnswer(question)).toBe(true);
  expect(selectStrategy(question)).toEqual({ kind, followUp: false });
});

it('inherits a topic only for a continuation', () => {
  const context = { recent: [
    { speaker: 'INTERVIEWER' as const, text: 'Design a URL shortener' },
    { speaker: 'ME' as const, text: 'I would use a database.' },
  ], earlier: [] };
  const strategy = selectStrategy('What about scaling?', context);
  expect(strategy).toEqual({ kind: 'System design', followUp: true });
  expect(strategyInstruction(strategy, false)).toContain('1–3 sentences');
  expect(strategyInstruction(strategy, true)).toContain('3–5 sentences');
  expect(selectStrategy('Why should we hire you?', context).kind).toBe('HR');
  expect(selectStrategy('Why should we hire you?', context, true).kind).toBe('Screenshot');
});

it('uses a single generation request with the chosen guidance and returns the label', async () => {
  generate.mockResolvedValueOnce([{ text: 'Here is my example.' }]);
  const response = await POST(new Request('http://localhost/api/answer', {
    method: 'POST',
    headers: { 'x-gemini-key': 'test' },
    body: JSON.stringify({
      question: 'Tell me about a time you failed.', responseStyle: 'short', speakingStyle: 'simple',
    }),
  }));
  expect(await response.text()).toBe('Here is my example.');
  expect(response.headers.get('X-Answer-Type')).toBe('Behavioral');
  expect(generate).toHaveBeenCalledOnce();
  expect(generate.mock.calls[0][0].config.systemInstruction).toContain('STAR story');
  expect(generate.mock.calls[0][0].config.systemInstruction).toContain('plain English');
  expect(generate.mock.calls[0][0].config.systemInstruction).toContain('20–40 words');
  expect(generate.mock.calls[0][0].config.maxOutputTokens).toBe(250);
});
