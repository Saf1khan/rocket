import { describe, it, expect } from 'vitest';
import {
  extractLatestQuestion,
  getTriggerDelayMs,
  isSelfEchoOfAnswer,
  shouldTriggerAnswer,
} from '@/lib/question-gate';

describe('self-echo suppression and latest question extraction', () => {
  it('suppresses transcript that mirrors the currently displayed answer', () => {
    const displayed =
      'If server logs show nothing, I would inspect client-side touch handlers, CSS pointer-events, and z-index overlays on mobile viewports.';
    const readingAloud =
      'If server logs show nothing I would inspect client side touch handlers and pointer events on mobile';

    expect(isSelfEchoOfAnswer(readingAloud, displayed)).toBe(true);
    expect(
      isSelfEchoOfAnswer('How would you design a distributed cache?', displayed)
    ).toBe(false);
  });

  it('extracts the latest interviewer question from a multi-sentence turn', () => {
    const mixedTurn =
      'To check the logs of that application we can fix that code logs. Thanks for explaining. If those logs show no errors, how would you investigate a button that fails on mobile?';
    expect(extractLatestQuestion(mixedTurn)).toBe(
      'Thanks for explaining. If those logs show no errors, how would you investigate a button that fails on mobile?'
    );
  });

  it('uses low-latency adaptive trigger delays for questions vs cues', () => {
    expect(getTriggerDelayMs('How would you scale Redis?')).toBe(140);
    expect(getTriggerDelayMs('Design a distributed rate limiter')).toBe(240);
    expect(getTriggerDelayMs('Why')).toBe(140);
    expect(getTriggerDelayMs('Let us talk about our backend architecture today')).toBe(750);
  });

  it('avoids re-firing on minor 1-3 word trailing extensions of the same question', () => {
    expect(
      shouldTriggerAnswer(
        'How would you design a rate limiter in Redis?',
        'How would you design a rate limiter'
      )
    ).toBe(false);
    expect(
      shouldTriggerAnswer(
        'How would you design a distributed rate limiter with sliding window?',
        'How would you design a rate limiter'
      )
    ).toBe(true);
  });
});
