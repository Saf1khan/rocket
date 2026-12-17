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

// SMART updates are snapshots. A newer partial replaces the previous preview.
export function liveDraft({ interimText, activeTurnText }: TranscriptState) {
  return interimText || activeTurnText;
}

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
    const finalText = (nextInterim || nextActive).trim();
    if (finalText) {
      nextTurns = [
        ...nextTurns,
        {
          id: `${now}-${event.speaker ?? 'INTERVIEWER'}-${nextTurns.length}`,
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

function speechWords(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function isSelfEchoOfAnswer(
  utterance: string,
  displayedAnswer: string
): boolean {
  if (!displayedAnswer || !utterance) return false;
  const words = speechWords(utterance);
  const answer = speechWords(displayedAnswer);
  if (words.length < 2 || !answer.length) return false;
  // Check contiguous phrases, not just shared technical vocabulary.
  const exact = (' ' + answer.join(' ') + ' ').includes(' ' + words.join(' ') + ' ');
  if (exact && (words.length >= 4 || /^(i|we|my|our|id|im|ive)$/.test(words[0] ?? ''))) return true;
  if (words.length < 6 || REQUEST.test(utterance.trim())) return false;
  const pairs = new Set(answer.slice(1).map((word, i) => answer[i] + ' ' + word));
  let matched = 0;
  for (let i = 1; i < words.length; i++) {
    if (pairs.has(words[i - 1] + ' ' + words[i])) matched++;
  }
  return matched / (words.length - 1) >= 0.65;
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

const REQUEST = /^(?:(?:and|so|now|next|please|okay|ok|then|also|well|actually)[,\s]+)*(?:what|why|how|when|where|which|who|whose|tell me|walk (?:me|us) through|describe|explain|design|implement|build|write|solve|scale|optimize|compare|contrast|define|show me|give (?:me|us)|difference between|let's talk about|(?:can|could|would|will|do|did|have|are) you|(?:is|are|does|do|can|would) (?:it|this|that|there|we)|what about|any (?:other|drawbacks|alternatives|questions))\b/i;
const FOLLOW_UP = /^(?:why|how|what else|then what|any drawbacks|another approach|time complexity|space complexity|trade-?offs|in [\w+#.]+)\?$/i;
const INCOMPLETE = /(?:[,:\u2014-]|\.\.\.|…|\b(?:a|an|the|your|our|and|or|with|about|between|using|into|for|of|to|from|if|because|how would you|how do you|can you|could you|would you|tell me|give me|what is|what are|explain|implement)|\byou design)$/i;
const REPHRASE = /\b(?:let me (?:rephrase|reword|start over)|scratch that|never mind|ignore (?:that|my last question)|i mean|what i meant was|sorry[, ]+instead)\b[,.?!:\s-]*/i;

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
  if (FOLLOW_UP.test(trimmed)) return true;
  if (/^(?:why|how|elaborate|introduce yourself|any drawbacks|another approach|time complexity|space complexity|trade-?offs)[.?!]?$/i.test(trimmed)) return true;
  if (/^(?:debug|reverse|sort|architect|outline)\s+\S/i.test(trimmed) && !INCOMPLETE.test(trimmed)) return true;
  if (INCOMPLETE.test(trimmed) || REPHRASE.test(trimmed)) return false;
  if (trimmed.endsWith('?')) return wordCount >= 2;
  return wordCount >= 2 && trimmed.split(/[,;:.!]\s+/).some(part => REQUEST.test(part));
}

// Previews are read-only. Only a final interviewer turn can carry a fragment forward.
export class QuestionDetector {
  private fragment = '';
  private expires = 0;

  reset() {
    this.fragment = '';
    this.expires = 0;
  }

  detect(text: string, final: boolean, now = Date.now()) {
    const parts = text.trim().split(REPHRASE);
    const interrupt = parts.length > 1;
    let candidate = parts.at(-1)!.trim();
    if (!interrupt && this.fragment && now < this.expires && candidate &&
        !normalizeText(candidate).startsWith(normalizeText(this.fragment)) &&
        (!REQUEST.test(candidate) || /^(?:design|build|implement|scale|optimize)\b/i.test(candidate)) &&
        !FILLER_REGEX.test(candidate)) {
      candidate = this.fragment + ' ' + candidate;
    }
    if (final) this.reset();
    if (INCOMPLETE.test(candidate)) {
      if (final && REQUEST.test(candidate)) {
        this.fragment = candidate.replace(/[,:\u2014-]+$|\.{3}$|…$/, '').slice(0, 500);
        this.expires = now + 5000;
      }
      return { interrupt, question: '' };
    }
    // A pause after an opening phrase is common during live transcription.
    if (!final && /(?:\b(?:how|what|why|where|when|which) (?:do|did|can|could|would|should|will|have|are) (?:you|we|they)|\b(?:can|could|would|will) you (?:describe|compare|build|write|give|show|walk)|\b(?:a|an|the|and|or|using|between|with|your|about|for|to))\??$/i.test(candidate)) {
      return { interrupt, question: '' };
    }
    const focused = extractLatestQuestion(candidate);
    return { interrupt, question: shouldTriggerAnswer(focused) ? focused : '' };
  }
}

export function getTriggerDelayMs(utterance: string): number {
  const trimmed = utterance.trim();
  if (!trimmed) return 700;
  if (trimmed.endsWith('?') || FOLLOW_UP.test(trimmed + '?')) return 140;
  if (REQUEST.test(trimmed) || QUESTION_CUE_REGEX.test(trimmed)) return 240;
  return 750;
}

// Text stability and silence overlap. Cap the wait for noisy microphones.
export function schedulePreview(
  question: string,
  lastSpeech: () => number,
  submit: () => void
) {
  const delay = getTriggerDelayMs(question);
  const deadline = performance.now() + Math.max(650, delay);
  const quiet = delay === 140 ? 180 : 260;
  function check() {
    const now = performance.now();
    const remaining = Math.min(deadline - now, lastSpeech() + quiet - now);
    if (remaining > 0) timer = setTimeout(check, Math.ceil(remaining));
    else submit();
  }
  let timer = setTimeout(check, delay);
  return () => clearTimeout(timer);
}
