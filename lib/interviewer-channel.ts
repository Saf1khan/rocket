import {
  INITIAL_TRANSCRIPT_STATE, applySmartTranscriptEvent, isSelfEchoOfAnswer, liveDraft, shouldTriggerAnswer,
  type LiveTranscriptEvent, type TranscriptState,
} from './question-gate';

type MicEvidence = {
  paused: boolean;
  votes: readonly ('ME' | 'INTERVIEWER')[];
  enrolled: boolean;
  answers: readonly string[];
};

export function micSpeaker(votes: MicEvidence['votes']) {
  const recent = votes.slice(-8);
  if (!recent.length) return 'UNKNOWN';
  const mine = recent.filter(vote => vote === 'ME').length;
  return mine >= recent.length * 0.6 ? 'ME' : 'INTERVIEWER';
}

// Keep provisional text private until it passes the same checks for captions,
// manual Answer now and automatic detection. Tab audio bypasses mic heuristics.
export class InterviewerChannel {
  private draft = INITIAL_TRANSCRIPT_STATE;
  private mine = false;
  private reading = false;
  private paused = false;

  reset() {
    this.draft = INITIAL_TRANSCRIPT_STATE;
    this.mine = this.reading = this.paused = false;
  }

  update(history: TranscriptState, event: LiveTranscriptEvent, mic?: MicEvidence) {
    const draft = applySmartTranscriptEvent(this.draft, { ...event, turnComplete: false });
    const text = liveDraft(draft);
    const speaker = mic?.enrolled ? micSpeaker(mic.votes) : 'INTERVIEWER';
    let hold = false;
    if (mic) {
      this.paused ||= mic.paused;
      const echo = mic.answers.some(answer => isSelfEchoOfAnswer(text, answer));
      // Initial votes may still be from the candidate. Reconsider only a fresh
      // question with sustained interviewer evidence, never a bare end marker.
      const previous = liveDraft(this.draft);
      if ((this.mine || this.reading) && !echo && !this.paused &&
          text !== previous && mic.votes.length >= 5 &&
          mic.votes.slice(-5).every(v => v === 'INTERVIEWER') &&
          (!this.reading || !text.toLowerCase().startsWith(previous.toLowerCase())) &&
          shouldTriggerAnswer(text)) {
        this.mine = this.reading = false;
      }
      this.mine ||= this.paused || (speaker === 'ME' && (mic.votes.length >= 3 || !!event.turnComplete));
      this.reading ||= echo;
      // A short prefix can still become a real follow-up. Wait for more words.
      hold = !event.turnComplete && ((mic.enrolled && mic.votes.length < 3) ||
        (text.trim().split(/\s+/).length <= 3 && !text.endsWith('?') &&
          mic.answers.some(answer => answer && answer.toLowerCase().includes(text.toLowerCase()))));
    }
    const hidden = this.mine || this.reading || hold || speaker === 'UNKNOWN';
    const base = { ...draft, committedTurns: history.committedTurns };
    const result = event.turnComplete
      ? applySmartTranscriptEvent(base, { turnComplete: true, speaker: this.mine || this.reading ? 'ME' : speaker })
      : base;
    const turn = result.committedTurns !== history.committedTurns ? result.committedTurns.at(-1) : undefined;
    const visible = hidden ? { ...INITIAL_TRANSCRIPT_STATE, committedTurns: history.committedTurns } : result;
    const reading = this.reading;
    if (event.turnComplete) this.reset();
    else this.draft = draft;
    return { visible, turn, reading };
  }
}
