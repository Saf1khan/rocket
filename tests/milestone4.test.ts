import { describe, it, expect } from 'vitest';
import {
  createNewSession,
  createSavedDocument,
  isSafePublicHttpUrl,
} from '@/lib/sessions';
import { buildTeleprompterSystemPrompt } from '@/lib/prompts';

describe('Parakeet-style session & document helpers', () => {
  it('creates typed sessions with documents and response style', () => {
    const doc = createSavedDocument('STAR Stories', 'Migrated Redis cluster');
    const sess = createNewSession({
      sessionType: 'mock',
      company: 'micro1',
      role: 'Software Engineer',
      jobDescription: 'System design and APIs',
      resumeId: 'res_1',
      documentId: doc.id,
      model: 'gemini-3.5-flash-lite',
      responseStyle: 'detailed',
      autoAnswer: true,
    });

    expect(sess.sessionType).toBe('mock');
    expect(sess.documentId).toBe(doc.id);
    expect(sess.status).toBe('active');
  });

  it('validates public http/https job links and blocks localhost SSRF', () => {
    expect(isSafePublicHttpUrl('https://jobs.lever.co/example/123')).toBe(true);
    expect(isSafePublicHttpUrl('http://localhost:3000/secret')).toBe(false);
    expect(isSafePublicHttpUrl('http://192.168.1.1/admin')).toBe(false);
    expect(isSafePublicHttpUrl('ftp://example.com')).toBe(false);
  });

  it('embeds documents and detailed style into system prompt', () => {
    const prompt = buildTeleprompterSystemPrompt({
      resume: 'TypeScript engineer',
      jobDescription: 'Backend role',
      documents: 'Owned payment gateway SLA 99.99%',
      sessionType: 'regular',
      responseStyle: 'detailed',
    });

    expect(prompt).toContain('ADDITIONAL REFERENCE DOCUMENTS:');
    expect(prompt).toContain('Owned payment gateway SLA 99.99%');
    expect(prompt).toContain('180 words');
  });
});
