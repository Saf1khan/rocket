import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/mock/route';
import { readMockResult, validExchanges, score } from '@/lib/mock-interview';
import { SessionRecorder, reviewText } from '@/lib/session-history';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class { models = { generateContent: generate }; },
}));

const exchange = { question: 'How did you reduce latency?', answer: 'I cached the product catalog.' };
const scores = { Relevance: 4, Clarity: 5, Depth: 3 };
const feedback = { scores, evidence: 'cached the product catalog', observation: 'You identified a concrete change.',
  improvement: 'Describe how you measured its impact.' };
const next = 'How did you measure the improvement?';
const session = { id: 'test', company: 'Demo', role: 'Developer' };

function request(body: object) {
  return new Request('http://localhost/api/mock', { method: 'POST',
    headers: { 'x-gemini-key': 'mock' }, body: JSON.stringify({ count: 3, ...body }) });
}

it('starts with a single question tailored to the target role', async () => {
  generate.mockResolvedValueOnce({ text: JSON.stringify({ next: exchange.question }) });
  const res = await POST(request({ rounds: [], role: 'App developer', resume: 'Built apps' }));
  expect(await res.json()).toEqual({ next: exchange.question });
  const prompt = JSON.parse(generate.mock.calls.at(-1)![0].contents);
  expect(prompt).toMatchObject({ role: 'App developer', candidate: 'Built apps' });
});

it('uses submitted answers for follow-ups and ignores supplied scores', async () => {
  generate.mockResolvedValueOnce({ text: JSON.stringify({ next, feedback }) });
  const res = await POST(request({ rounds: [{ ...exchange, scores: 'fake' }] }));
  expect(await res.json()).toEqual({ next, feedback });
  expect(JSON.parse(generate.mock.calls.at(-1)![0].contents).rounds).toEqual([exchange]);
});

it('rejects fabricated evidence and score values outside the rubric', () => {
  for (const patch of [{ evidence: 'I used Kafka' }, { scores: { ...scores, Depth: 6 } },
    { scores: { ...scores, Depth: 3.5 } }, { scores: {} }]) {
    expect(readMockResult({ next, feedback: { ...feedback, ...patch } }, [exchange], 3)).toBeUndefined();
  }
});

it('prevents repeated or multiple questions and stops after the chosen length', () => {
  expect(readMockResult({ next: exchange.question, feedback }, [exchange], 3)).toBeUndefined();
  expect(readMockResult({ next: 'How? Why?', feedback }, [exchange], 3)).toBeUndefined();
  expect(readMockResult({ next, feedback }, Array(3).fill(exchange), 3)).toEqual({ next: '', feedback });
});

it('bounds input and returns a retryable error on malformed AI output', async () => {
  expect(validExchanges([exchange], 9)).toBe(false);
  expect(validExchanges(Array(4).fill(exchange), 3)).toBe(false);
  expect((await POST(request({ rounds: [{ ...exchange, answer: ' ' }] }))).status).toBe(400);
  generate.mockResolvedValueOnce({ text: 'not JSON' });
  expect((await POST(request({ rounds: [exchange] }))).status).toBe(502);
});

it('retains only numeric results by default and averages all completed answers', () => {
  const recorder = new SessionRecorder();
  recorder.recordRound({ ...exchange, ...feedback });
  recorder.recordRound({ ...exchange, ...feedback, scores: { ...scores, Depth: 5 } });
  const review = recorder.finish(session)!;
  expect(review.mock?.scores.Depth).toBe(4);
  expect(review.mock?.completed).toBe(2);
  expect(score(review.mock!.scores)).toBe('4.3');
  expect(review.text).toBeUndefined();
  expect(JSON.stringify(review)).not.toContain('catalog');
  expect(reviewText(review)).not.toContain(feedback.improvement);
});

it('exports submitted text and coaching only after opt-in', () => {
  const recorder = new SessionRecorder();
  recorder.setRetention(true);
  recorder.recordRound({ ...exchange, ...feedback });
  const review = recorder.finish(session)!;
  expect(review.text?.turns.map(t => t.speaker)).toEqual(['INTERVIEWER', 'ME']);
  expect(reviewText(review)).toContain(feedback.improvement);
});
