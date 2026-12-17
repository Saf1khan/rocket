import type { AnswerStrategy } from './answer-strategy';

export const lengths = {
  short: { label: 'Short', words: '20–40', tokens: 250, followUp: 180, code: 800 },
  balanced: { label: 'Balanced', words: '50–90', tokens: 450, followUp: 300, code: 950 },
  concise: { label: 'Concise', words: 'up to 110', tokens: 450, followUp: 300, code: 950 },
  detailed: { label: 'Detailed', words: '100–180', tokens: 700, followUp: 450, code: 1400 },
};

export const tones = {
  natural: {
    label: 'Natural',
    instruction: 'Use everyday speech, contractions and varied sentence lengths. Sound like a conversation with a colleague.',
  },
  professional: {
    label: 'Professional',
    instruction: 'Use measured, polished language and complete sentences. Avoid slang and corporate clichés.',
  },
  simple: {
    label: 'Simple English',
    instruction: 'Use familiar words and short sentences with one idea each. Explain essential jargon in plain English.',
  },
  technical: {
    label: 'Technical',
    instruction: 'Use precise domain terminology. Explain mechanisms, constraints and trade-offs when relevant. Avoid jargon on personal questions.',
  },
  confident: {
    label: 'Confident',
    instruction: 'Lead with the main point in active voice. Avoid filler and unnecessary hedging. State assumptions and uncertainty honestly.',
  },
};

export type ResponseStyle = keyof typeof lengths;
export type SpeakingStyle = keyof typeof tones;
export type Preferences = { responseStyle: ResponseStyle; speakingStyle: SpeakingStyle };

export function resolvePreferences(length: unknown, tone: unknown): Preferences {
  return {
    responseStyle: typeof length === 'string' && Object.hasOwn(lengths, length)
      ? length as ResponseStyle : 'concise',
    speakingStyle: typeof tone === 'string' && Object.hasOwn(tones, tone)
      ? tone as SpeakingStyle : 'natural',
  };
}

export function answerBudget(strategy: AnswerStrategy, length: ResponseStyle) {
  const limits = lengths[length];
  if (strategy.followUp) return limits.followUp;
  return strategy.kind === 'Coding' || strategy.kind === 'Screenshot' ? limits.code : limits.tokens;
}
