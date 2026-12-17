import { afterEach, expect, it, vi } from 'vitest';
import { recordVoice } from '@/lib/voice-enrollment';

afterEach(() => vi.unstubAllGlobals());

it('stops recording and releases the microphone on cancellation', async () => {
  const stop = vi.fn();
  const close = vi.fn();
  const track = { readyState: 'live', stop };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({
    getAudioTracks: () => [track], getVideoTracks: () => [], getTracks: () => [track],
  }) } });
  vi.stubGlobal('AudioContext', class {
    resume = async () => {};
    close = close;
    audioWorklet = { addModule: async () => {} };
    createMediaStreamSource() { return { connect: () => {} }; }
  });
  const port = { onmessage: null };
  vi.stubGlobal('AudioWorkletNode', class { port = port; });
  const controller = new AbortController();
  const result = recordVoice(controller.signal, () => {});
  await vi.waitFor(() => expect(port.onmessage).toBeTypeOf('function'));
  controller.abort();
  await expect(result).rejects.toThrow();
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(port.onmessage).toBeNull();
});
