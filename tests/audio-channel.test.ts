import { expect, it, vi } from 'vitest';
import { candidateChannel, connectChannel } from '@/lib/audio-channel';
import { INITIAL_TRANSCRIPT_STATE, applySmartTranscriptEvent } from '@/lib/question-gate';

it('keeps overlapping microphone and tab drafts independent', () => {
  const mic = candidateChannel();
  const tab = { ...INITIAL_TRANSCRIPT_STATE, activeTurnText: 'What about scaling?' };
  expect(mic(tab, { cumulativeTurnText: 'I used Redis.' })).toBe(tab);
  const merged = mic(tab, { turnComplete: true });
  expect(merged.activeTurnText).toBe(tab.activeTurnText);
  const done = applySmartTranscriptEvent(merged, { turnComplete: true, speaker: 'INTERVIEWER' });
  expect(done.committedTurns).toMatchObject([
    { speaker: 'ME', text: 'I used Redis.' },
    { speaker: 'INTERVIEWER', text: 'What about scaling?' },
  ]);
});

it('routes PCM independently with a separate silence timer per input', () => {
  class Node {
    port: { onmessage: (event: MessageEvent) => void } = { onmessage: () => {} };
  }
  const inputs = new Map<MediaStream, Node>();
  const context = {
    createMediaStreamSource: (stream: MediaStream) => ({
      connect: (node: Node) => inputs.set(stream, node),
    }),
  } as unknown as AudioContext;
  const mic = {} as MediaStream;
  const tab = {} as MediaStream;
  const sendMic = vi.fn();
  const sendTab = vi.fn();
  vi.stubGlobal('AudioWorkletNode', Node);
  try {
    connectChannel(context, mic, vi.fn(), sendMic);
    connectChannel(context, tab, vi.fn(), sendTab);
    const emit = (source: MediaStream, rms: number) =>
      inputs.get(source)!.port.onmessage({ data: { pcm: source, rms } } as MessageEvent);
    emit(mic, 0.1);
    emit(tab, 0);
    expect(sendTab).not.toHaveBeenCalled();
    emit(tab, 0.1);
    expect(sendTab.mock.calls[0][0]).toBe(tab);
    expect(sendMic).toHaveBeenCalledTimes(1);
    expect(sendMic.mock.calls[0][0]).toBe(mic);
  } finally {
    vi.unstubAllGlobals();
  }
});
