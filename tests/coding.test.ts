import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/answer/route';
import { languages, readCodingTask, sections, splitSolution } from '@/lib/coding';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class { models = { generateContentStream: generate }; },
}));

function request(body: object) {
  return new Request('http://localhost/api/answer', {
    method: 'POST', headers: { 'x-gemini-key': 'test' }, body: JSON.stringify(body),
  });
}

it.each(languages)('supports %s', language => {
  expect(readCodingTask({ language })?.language).toBe(language);
});

it('keeps headings inside code fences intact during streaming', () => {
  const text = '## Solution\n```python\n# Approach\nprint(1)';
  expect(splitSolution(text)).toEqual([{ title: 'Solution', text: '```python\n# Approach\nprint(1)\n' }]);
  expect(splitSolution(text + '\n```\n## Complexity\nO(1)')).toHaveLength(2);
  expect(splitSolution('What is the input?')[0].text).toContain('What is the input?');
});

it('routes screenshot-only requests without including resume or conversation', async () => {
  generate.mockResolvedValueOnce([{ text: '## Problem\nSort a list' }]);
  const response = await POST(request({
    coding: { language: 'Java' }, imageBase64: 'AQ==', imageMimeType: 'image/jpeg',
    resume: 'Private resume', history: [{ text: 'Private conversation' }],
  }));
  expect(response.headers.get('X-Answer-Type')).toBe('Coding');
  expect(await response.text()).toContain('Sort a list');
  const input = generate.mock.calls.at(-1)![0];
  expect(JSON.stringify(input)).not.toContain('Private');
  expect(input.contents[0].parts[0].inlineData.data).toBe('AQ==');
  expect(input.config.systemInstruction).toContain('in Java');
  for (const section of sections) expect(input.config.systemInstruction).toContain('## ' + section);
});

it('sends the selected solution with a requested change', async () => {
  generate.mockResolvedValueOnce([{ text: 'Revised' }]);
  const response = await POST(request({
    coding: { language: 'Rust', previous: 'Original binary search' }, question: 'Make it iterative',
  }));
  expect(await response.text()).toBe('Revised');
  const input = generate.mock.calls.at(-1)![0];
  expect(input.contents[0].parts[0].text).toContain('Original binary search');
  expect(input.contents[0].parts[0].text).toContain('Make it iterative');
});

it.each([
  { coding: { language: 'Unknown' }, question: 'Sort' },
  { coding: { language: 'SQL' }, question: '' },
  { coding: { language: 'SQL' }, imageBase64: 'abc', imageMimeType: 'text/html' },
  { coding: { language: 'SQL', previous: 'x'.repeat(24001) }, question: 'Sort' },
])('rejects malformed coding tasks', async body => {
  expect((await POST(request(body))).status).toBe(400);
});
