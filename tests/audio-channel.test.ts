import { expect, it, vi } from 'vitest';
import { candidateChannel, connectChannel, createSpeechGate } from '@/lib/audio-channel';
import { INITIAL_TRANSCRIPT_STATE, applySmartTranscriptEvent } from '@/lib/question-gate';

const frame = (id: number) => Uint8Array.of(id).buffer;

it('recovers the last three quiet frames in order without counting them as speech', () => {
  const sent: number[] = [];
  const speech = vi.fn();
  const gate = createSpeechGate(pcm => sent.push(new Uint8Array(pcm)[0]), speech);
  for (let i = 0; i < 5; i++) gate(frame(i), 0.001, i * 100);
  expect(sent).toEqual([]);
  gate(frame(5), 0.005, 500);
  gate(frame(6), 0.008, 600);
  expect(sent).toEqual([2, 3, 4, 5, 6]);
  expect(speech.mock.calls.map(([time]) => time)).toEqual([500, 600]);
});

it('keeps brief pauses, closes on silence and never replays stale audio', () => {
  const sent: number[] = [];
  const gate = createSpeechGate(pcm => sent.push(new Uint8Array(pcm)[0]));
  gate(frame(0), 0.04, 0);
  for (let i = 1; i <= 8; i++) gate(frame(i), 0, i * 100);
  gate(frame(9), 0.04, 3000);
  expect(sent).toEqual([0, 1, 2, 3, 4, 5, 6, 9]);
});

it('adapts to steady room noise, then recovers sensitivity after the room quiets', () => {
  const send = vi.fn();
  const speech = vi.fn();
  const gate = createSpeechGate(send, speech);
  for (let i = 0; i < 20; i++) gate(frame(i), 0.013 + (i % 2) * 0.001, i * 100);
  send.mockClear();
  speech.mockClear();
  gate(frame(20), 0.014, 2000);
  expect(send).not.toHaveBeenCalled();
  gate(frame(21), 0.04, 2100);
  for (let i = 22; i < 35; i++) gate(frame(i), 0.001, i * 100);
  gate(frame(35), 0.005, 3500);
  expect(speech.mock.calls.map(([time]) => time)).toEqual([2100, 3500]);
});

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
