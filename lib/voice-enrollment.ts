import { requestAudio } from './audio-channel';
import { enrollmentFrames, VoiceEnrollment } from './voiceprint';

export async function recordVoice(signal: AbortSignal, progress: (frames: number) => void) {
  const stream = await requestAudio('mic');
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timeout);
    if (node) node.port.onmessage = null;
    stream.getTracks().forEach(track => track.stop());
    if (context && context.state !== 'closed') void context.close();
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    signal.throwIfAborted();
    const ctx = new AudioContext();
    context = ctx;
    await ctx.resume();
    await ctx.audioWorklet.addModule('/pcm-processor.js');
    signal.throwIfAborted();
    const input = new AudioWorkletNode(ctx, 'pcm-processor');
    node = input;
    const enrollment = new VoiceEnrollment();
    progress(0);
    await new Promise<void>((resolve, reject) => {
      const interrupted = () => reject(new Error('Recording interrupted. Check the microphone and retry.'));
      stream.getAudioTracks()[0].onended = interrupted;
      signal.addEventListener('abort', interrupted, { once: true });
      timeout = setTimeout(interrupted, 40000);
      input.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer }>) => {
        const frames = enrollment.add(new Int16Array(data.pcm));
        if (frames % 10 === 0) progress(frames);
        if (frames === enrollmentFrames) resolve();
      };
      ctx.createMediaStreamSource(stream).connect(input);
    });
    signal.throwIfAborted();
    return enrollment.finish();
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}
