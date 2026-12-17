import { applySmartTranscriptEvent, INITIAL_TRANSCRIPT_STATE, type LiveTranscriptEvent, type TranscriptState } from './question-gate';

export const speechThreshold = 0.012;

export async function requestAudio(source: 'mic' | 'tab'): Promise<MediaStream> {
  const devices = navigator.mediaDevices;
  if (source === 'mic' && !devices?.getUserMedia) {
    throw new Error('Microphone unavailable. Use HTTPS or localhost in a supported browser.');
  }
  if (source === 'tab' && !devices?.getDisplayMedia) {
    throw new Error('Tab capture unavailable. Use a supported browser or disable tab audio.');
  }
  const stream = source === 'tab'
    ? await devices.getDisplayMedia({ video: true, audio: true })
    : await devices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
  try {
    if (stream.getAudioTracks()[0]?.readyState !== 'live') {
      throw new Error(source === 'tab'
        ? 'Select the meeting tab and enable Share tab audio, then try again.'
        : 'No live microphone found. Connect a microphone and retry.');
    }
    const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
    if (surface && surface !== 'browser') throw new Error('Choose a browser tab to isolate meeting audio.');
    stream.getVideoTracks().forEach(track => track.stop());
    return stream;
  } catch (error) {
    stream.getTracks().forEach(track => track.stop());
    throw error;
  }
}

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
    if (data.rms >= speechThreshold) lastSpeech = now;
    if (now - lastSpeech <= 600) send(data.pcm);
  };
  context.createMediaStreamSource(stream).connect(node);
}
