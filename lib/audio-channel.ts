import { applySmartTranscriptEvent, INITIAL_TRANSCRIPT_STATE, type LiveTranscriptEvent, type TranscriptState } from './question-gate';

// The worklet emits 100 ms frames. Keep the quiet onset locally until speech
// starts, and never feed replayed frames into speaker voting or pause timing.
export function createSpeechGate(
  send: (pcm: ArrayBuffer) => void,
  onSpeech?: (time: number, pcm: ArrayBuffer) => void
) {
  const pending: { pcm: ArrayBuffer; time: number }[] = [];
  const levels: number[] = [];
  let lastSpeech = -Infinity;
  let floor = 0.003;

  return (pcm: ArrayBuffer, rms: number, now: number) => {
    levels.push(rms);
    if (levels.length > 10) levels.shift();
    const low = Math.min(...levels);
    // Learn steady background hum even when it initially opens the gate.
    // Avoid learning the peaks of varying speech as room noise.
    if (levels.length === 10 && Math.max(...levels) <= low * 1.25) {
      floor = low;
    } else if (rms < floor) {
      floor += (rms - floor) * 0.35;
    }
    const threshold = Math.min(0.025, Math.max(0.003, floor * 2));
    const speech = rms >= threshold;
    if (speech) {
      lastSpeech = now;
      for (const frame of pending) {
        if (now - frame.time <= 400) send(frame.pcm);
      }
      pending.length = 0;
    }
    if (now - lastSpeech <= 600) {
      send(pcm);
      if (speech) onSpeech?.(now, pcm);
    } else {
      pending.push({ pcm, time: now });
      if (pending.length > 3) pending.shift();
    }
  };
}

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
  send: (pcm: ArrayBuffer) => void,
  onSpeech?: (time: number, pcm: ArrayBuffer) => void
) {
  const node = new AudioWorkletNode(context, 'pcm-processor');
  const processFrame = createSpeechGate(send, onSpeech);
  node.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    if (context.state === 'closed') return;
    level(Math.min(1, data.rms * 6));
    processFrame(data.pcm, data.rms, performance.now());
  };
  context.createMediaStreamSource(stream).connect(node);
}
