import { describe, it, expect } from 'vitest';
import {
  extractCustomVocabulary,
  buildTeleprompterSystemPrompt,
} from '@/lib/prompts';
import {
  INITIAL_TRANSCRIPT_STATE,
  applySmartTranscriptEvent,
  liveDraft,
  shouldTriggerAnswer,
} from '@/lib/question-gate';

describe('extractCustomVocabulary', () => {
  it('prioritizes explicit terms, extracts tech tokens, deduplicates, and caps at 1000', () => {
    const resume = 'Built microservices in TypeScript, Next.js, Kafka, Kubernetes, and PostgreSQL.';
    const jd = 'Looking for Kubernetes, gRPC, Redis, and AWS experience.';
    const extra = 'ParakeetAI, Kafka, GraphQL';

    const vocab = extractCustomVocabulary(resume, jd, extra);
    expect(vocab).toContain('ParakeetAI');
    expect(vocab).toContain('Kafka');
    expect(vocab).toContain('Kubernetes');
    expect(vocab).toContain('Next.js');
    expect(vocab.filter((t) => t.toLowerCase() === 'kafka')).toHaveLength(1);
    expect(vocab.filter((t) => t.toLowerCase() === 'kubernetes')).toHaveLength(1);

    const hugeExtras = Array.from({ length: 1200 }, (_, i) => `CustomTerm${i}`).join(', ');
    expect(extractCustomVocabulary('', '', hugeExtras)).toHaveLength(1000);
  });
});

describe('applySmartTranscriptEvent (SMART cumulative replacement)', () => {
  it('shows newer partials and retains the last preview when the turn ends', () => {
    const first = applySmartTranscriptEvent(INITIAL_TRANSCRIPT_STATE, { cumulativeTurnText: 'How would' });
    const next = applySmartTranscriptEvent(first, { interimText: 'How would you scale Redis?' });
    expect(liveDraft(next)).toBe('How would you scale Redis?');
    const done = applySmartTranscriptEvent(next, { turnComplete: true });
    expect(done.committedTurns.at(-1)?.text).toBe(liveDraft(next));
    expect(liveDraft(done)).toBe('');
    const corrected = applySmartTranscriptEvent(next, { cumulativeTurnText: 'How would you scale reads?', turnComplete: true });
    expect(corrected.committedTurns.at(-1)?.text).toBe('How would you scale reads?');
  });

  it('replaces activeTurnText on cumulative updates instead of duplicating words', () => {
    let state = INITIAL_TRANSCRIPT_STATE;
    state = applySmartTranscriptEvent(state, { interimText: 'How would' });
    expect(state.interimText).toBe('How would');

    state = applySmartTranscriptEvent(state, {
      cumulativeTurnText: 'How would you design',
    });
    expect(state.activeTurnText).toBe('How would you design');
    expect(state.interimText).toBe('');

    state = applySmartTranscriptEvent(state, {
      cumulativeTurnText: 'How would you design a rate limiter?',
    });
    expect(state.activeTurnText).toBe('How would you design a rate limiter?');

    state = applySmartTranscriptEvent(state, { turnComplete: true }, 1000);
    expect(state.activeTurnText).toBe('');
    expect(state.committedTurns).toHaveLength(1);
    expect(state.committedTurns[0].text).toBe('How would you design a rate limiter?');
  });
});

describe('shouldTriggerAnswer (Noise & Quota Gate)', () => {
  it('skips small talk and duplicate utterances', () => {
    expect(shouldTriggerAnswer('Okay, got it.')).toBe(false);
    expect(shouldTriggerAnswer('Can you hear me?')).toBe(false);
    expect(shouldTriggerAnswer('Makes sense!')).toBe(false);
    expect(
      shouldTriggerAnswer(
        'How did you scale Redis?',
        'how did you scale redis?'
      )
    ).toBe(false);
  });

  it('triggers on real behavioral, system design, and technical prompts', () => {
    expect(shouldTriggerAnswer('How would you design a distributed rate limiter?')).toBe(true);
    expect(shouldTriggerAnswer('Tell me about a time your production database went down')).toBe(true);
    expect(shouldTriggerAnswer('Walk me through the architecture of your payment service')).toBe(true);
  });
});

describe('buildTeleprompterSystemPrompt', () => {
  it('embeds [SKIP] rule, resume, and job description', () => {
    const prompt = buildTeleprompterSystemPrompt({
      resume: '5 years Node.js and Kafka',
      jobDescription: 'Senior Backend Engineer',
    });
    expect(prompt).toContain('[SKIP]');
    expect(prompt).toContain("candidate's actual role");
    expect(prompt).toContain('5 years Node.js and Kafka');
    expect(prompt).toContain('Senior Backend Engineer');
  });
});
