import { describe, expect, it, vi } from 'vitest';
import { extractDraft, readProfile } from '@/lib/candidate-profile';
import { buildTeleprompterSystemPrompt } from '@/lib/prompts';
import { POST } from '@/app/api/profile/route';

const generateContent = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class { models = { generateContent }; },
}));

const resume = 'Junior designer\nImproved checkout by 12%';
const draft = extractDraft({ role: ['Junior designer'], results: ['Improved checkout by 12%'] }, resume)!;
const request = (text: string) => new Request('http://localhost/api/profile', {
  method: 'POST', headers: { 'x-gemini-key': 'test' }, body: JSON.stringify({ resume: text }),
});

describe('candidate profile', () => {
  it('retains matching excerpts, filters invented details and removes duplicates', () => {
    expect(extractDraft({
      role: ['Junior designer', 'Junior designer', 'CEO'],
      results: ['Improved checkout by 50%', 'Improved   checkout by 12%'],
      skills: 'malformed',
    }, resume)).toEqual(draft);
    expect(draft.skills).toBe('');
  });

  it('rejects empty, incomplete and oversized profiles', () => {
    expect(readProfile({ ...draft, role: '', results: '' })).toBeUndefined();
    expect(readProfile({ role: 'Test' })).toBeUndefined();
    expect(readProfile({ ...draft, skills: 'x'.repeat(1201) })).toBeUndefined();
  });

  it('uses reviewed edits without reintroducing removed claims', () => {
    const prompt = buildTeleprompterSystemPrompt({
      resume, jobDescription: 'Design lead', profile: { ...draft, results: '', role: 'Product designer' },
    });
    expect(prompt).toContain('Product designer');
    expect(prompt).not.toContain('12%');
    expect(prompt).not.toContain('Junior designer');
    expect(prompt).toContain('Never invent');
  });

  it('rejects invalid resume sizes before calling the provider', async () => {
    expect((await POST(request('  '))).status).toBe(400);
    expect((await POST(request('x'.repeat(40001)))).status).toBe(400);
  });

  it('returns only grounded fields from the API', async () => {
    generateContent.mockResolvedValueOnce({ text: JSON.stringify({ role: ['Junior designer'], skills: ['Kafka'] }) });
    const response = await POST(request(resume));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ profile: { role: 'Junior designer', skills: '' } });
  });

  it('handles unusable or malformed model output', async () => {
    generateContent.mockResolvedValueOnce({ text: '{}' }).mockResolvedValueOnce({ text: 'broken' });
    expect((await POST(request(resume))).status).toBe(422);
    expect((await POST(request(resume))).status).toBe(502);
  });
});
