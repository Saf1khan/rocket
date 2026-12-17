import { applySmartTranscriptEvent, INITIAL_TRANSCRIPT_STATE, type LiveTranscriptEvent, type TranscriptState } from './question-gate';

// Keep microphone drafts out of the interviewer's live text and answer gate.
export function candidateChannel() {
  let draft = INITIAL_TRANSCRIPT_STATE;
  return (history: TranscriptState, event: LiveTranscriptEvent) => {
    draft = applySmartTranscriptEvent(
      { ...draft, committedTurns: history.committedTurns },
      { ...event, speaker: 'ME' }
    );
    return draft.committedTurns === history.committedTurns
      ? history : { ...history, committedTurns: draft.committedTurns };
  };
}

export function connectChannel(
  context: AudioContext,
  stream: MediaStream,
  level: (value: number) => void,
  send: (pcm: ArrayBuffer) => void
) {
  const node = new AudioWorkletNode(context, 'pcm-processor');
  let lastSpeech = -Infinity;
  node.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    if (context.state === 'closed') return;
    level(Math.min(1, data.rms * 6));
    const now = performance.now();
    if (data.rms >= 0.012) lastSpeech = now;
    if (now - lastSpeech <= 600) send(data.pcm);
  };
  context.createMediaStreamSource(stream).connect(node);
}
