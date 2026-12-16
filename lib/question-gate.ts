export interface TranscriptTurn {
  id: string;
  text: string;
  speaker: 'ME' | 'INTERVIEWER' | 'UNKNOWN';
  timestamp: number;
}

export interface TranscriptState {
  committedTurns: TranscriptTurn[];
  activeTurnText: string;
  interimText: string;
}

export interface LiveTranscriptEvent {
  interimText?: string;
  cumulativeTurnText?: string;
  turnComplete?: boolean;
  speaker?: 'ME' | 'INTERVIEWER' | 'UNKNOWN';
}

export const INITIAL_TRANSCRIPT_STATE: TranscriptState = {
  committedTurns: [],
  activeTurnText: '',
  interimText: '',
};

const MAX_HISTORY_TURNS = 12;

export function applySmartTranscriptEvent(
  state: TranscriptState,
  event: LiveTranscriptEvent,
  now = Date.now()
): TranscriptState {
  let nextActive = state.activeTurnText;
  let nextInterim = state.interimText;
  let nextTurns = state.committedTurns;

  if (typeof event.interimText === 'string') {
    nextInterim = event.interimText.trim();
  }

  if (typeof event.cumulativeTurnText === 'string') {
    const cleaned = event.cumulativeTurnText.trim();
    if (cleaned) {
      nextActive = cleaned;
      nextInterim = '';
    }
  }

  if (event.turnComplete) {
    const finalText = (nextActive || nextInterim).trim();
    if (finalText) {
      nextTurns = [
        ...nextTurns,
        {
          id: `${now}-${nextTurns.length}`,
          text: finalText,
          speaker: event.speaker ?? 'INTERVIEWER',
          timestamp: now,
        },
      ].slice(-MAX_HISTORY_TURNS);
    }
    nextActive = '';
    nextInterim = '';
  }

  return {
    committedTurns: nextTurns,
    activeTurnText: nextActive,
    interimText: nextInterim,
  };
}

const FILLER_REGEX =
  /^(okay|ok|alright|sure|yeah|yes|no|uh[- ]?huh|got it|makes sense|thank you|thanks|cool|great|right|hello|hi|can you hear me|one second|hold on|hello one two three|testing one two)[.!?,\s]*$/i;

const QUESTION_CUE_REGEX =
  /(\?$|\b(what|why|how|when|where|which|who|tell me|walk me through|describe|explain|design|implement|build|scale|optimize|compare|difference between|could you|can you|would you|have you ever|give me an example|let's talk about)\b)/i;

export function normalizeText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

const ECHO_STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'to', 'of', 'and', 'or', 'in', 'on', 'for',
  'with', 'that', 'this', 'it', 'we', 'i', 'you', 'can', 'would', 'if', 'so',
]);

export function isSelfEchoOfAnswer(
  utterance: string,
  displayedAnswer: string
): boolean {
  const cleanU = normalizeText(utterance).replace(/[^a-z0-9\s]/g, '');
  const cleanA = normalizeText(displayedAnswer).replace(/[^a-z0-9\s]/g, '');
  if (!cleanU || !cleanA) return false;

  const uWords = cleanU
    .split(' ')
    .filter((w) => w.length > 2 && !ECHO_STOP_WORDS.has(w));
  if (uWords.length < 4) return false;

  const answerWordSet = new Set(cleanA.split(' ').filter(Boolean));
  let matched = 0;
  for (const w of uWords) {
    if (answerWordSet.has(w)) matched++;
  }
  return matched / uWords.length >= 0.65;
}

export function extractLatestQuestion(utterance: string): string {
  const trimmed = utterance.trim();
  if (!trimmed) return '';

  const sentences = trimmed
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) return trimmed;

  for (let i = sentences.length - 1; i >= 0; i--) {
    const s = sentences[i];
    if (s.endsWith('?') || QUESTION_CUE_REGEX.test(s)) {
      const prev = i > 0 && sentences[i - 1].length <= 60 ? `${sentences[i - 1]} ` : '';
      return `${prev}${s}`.trim();
    }
  }

  return sentences.slice(-2).join(' ').trim();
}

export function shouldTriggerAnswer(
  utterance: string,
  lastTriggeredUtterance = ''
): boolean {
  const trimmed = utterance.trim();
  if (!trimmed) return false;

  const normalized = normalizeText(trimmed);
  const prevNormalized = normalizeText(lastTriggeredUtterance);
  if (normalized === prevNormalized) return false;
  if (
    prevNormalized &&
    normalized.startsWith(prevNormalized) &&
    normalized.slice(prevNormalized.length).trim().split(' ').filter(Boolean).length <= 3
  ) {
    return false;
  }
  if (FILLER_REGEX.test(trimmed)) return false;

  const wordCount = normalized.split(' ').filter(Boolean).length;
  if (trimmed.endsWith('?') && wordCount >= 3) return true;
  if (QUESTION_CUE_REGEX.test(trimmed) && wordCount >= 3) return true;

  return wordCount >= 7;
}

export function getTriggerDelayMs(utterance: string): number {
  const trimmed = utterance.trim();
  if (!trimmed) return 700;
  if (trimmed.endsWith('?')) return 380;
  if (QUESTION_CUE_REGEX.test(trimmed)) return 550;
  return 750;
}
