import { aiFetch } from './ai-fetch';
import { connectChannel, requestAudio, speechThreshold } from './audio-channel';
import { GeminiLiveTranscriber } from './live-transcribe';
import type { InterviewSession } from './sessions';

export type AudioSource = 'mic' | 'tab';
export type CheckResult = { detail: string; sample?: string };

export function checkAudio(source: AudioSource, signal: AbortSignal, meter: (level: number) => void) {
  return new Promise<CheckResult>((resolve, reject) => {
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let done = false;
    let frames = 0;
    let timeout = setTimeout(() => finish('Input timed out. Allow access and retry.'), 30000);
    function cancel() { finish('Check cancelled.'); }
    function finish(error?: string) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      stream?.getTracks().forEach(track => track.stop());
      void context?.close().catch(() => {});
      if (error) reject(new Error(error));
      else resolve({ detail: 'Audio detected' });
    }
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel);
    async function listen() {
      // Open the picker directly from the click. Late permission grants still need cleanup.
      stream = await requestAudio(source);
      if (done) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      stream.getAudioTracks()[0].onended = () => finish('Input disconnected. Reconnect and retry.');
      clearTimeout(timeout);
      timeout = setTimeout(() => finish(source === 'tab'
        ? 'No sound detected. Play audio in the selected tab and retry.'
        : 'No sound detected. Unmute your microphone and speak while testing.'), 8000);
      context = new AudioContext();
      await context.resume();
      if (done) return;
      await context.audioWorklet.addModule('/pcm-processor.js');
      if (done) return;
      connectChannel(context, stream, level => {
        if (done) return;
        meter(level);
        if (level >= speechThreshold * 6 && ++frames >= 4) finish();
      }, () => {});
    }
    listen().catch(error => {
      if (error?.name === 'NotAllowedError') {
        finish(source === 'tab' ? 'Sharing cancelled or blocked. Select a tab and share its audio.'
          : 'Microphone blocked. Allow access in browser settings and retry.');
      } else if (error?.name === 'NotFoundError') {
        finish('No input device found. Connect one and retry.');
      } else {
        finish(error instanceof Error ? error.message : 'Unable to check audio.');
      }
    });
  });
}

export function checkTranscription(apiKey: string, signal: AbortSignal) {
  return new Promise<CheckResult>((resolve, reject) => {
    const start = performance.now();
    const timeout = setTimeout(() => finish('Connection timed out. Check your network and retry.'), 18000);
    const cancel = () => finish('Check cancelled.');
    // Require an actual Gemini handshake. Browser speech fallback would open the microphone.
    const connection = new GeminiLiveTranscriber([], {
      onTranscript: () => {},
      onStatusChange: (status, detail) => {
        if (status === 'listening') finish();
        if (status === 'error') finish(detail || 'Live transcription unavailable.');
      },
    }, apiKey, 'tab');
    function finish(error?: string) {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      connection.stop();
      if (error) reject(new Error(error));
      else resolve({ detail: 'Connected in ' + Math.round(performance.now() - start) + ' ms' });
    }
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel);
    void connection.start().catch(() => finish('Unable to connect to live transcription.'));
  });
}

export async function checkAnswer(model: InterviewSession['model'], apiKey: string, signal: AbortSignal): Promise<CheckResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey?.trim()) headers['x-gemini-key'] = apiKey.trim();
  const start = performance.now();
  const response = await aiFetch('/api/answer', {
    method: 'POST', headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    body: JSON.stringify({ model, sessionType: 'mock', responseStyle: 'short',
      question: 'What is teamwork? Answer in one short sentence.' }),
  });
  if (!response.ok) throw new Error('Answer service returned ' + response.status + '. Check API access and quota.');
  const sample = (await response.text()).trim();
  if (!sample || sample.startsWith('[SKIP]')) throw new Error('No sample answer returned. Retry the check.');
  const used = response.headers.get('X-Model-Used') || model;
  return {
    detail: (used === model ? 'Answered' : 'Fallback ' + used) + ' in ' + ((performance.now() - start) / 1000).toFixed(1) + 's',
    sample: sample.slice(0, 500),
  };
}
