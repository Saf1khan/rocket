import { afterEach, expect, it, vi } from 'vitest';
import { checkAnswer, checkAudio, checkTranscription } from '@/lib/readiness';
import { requestAudio } from '@/lib/audio-channel';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const model = 'gemini-3.5-flash-lite';

it('only sends the generic sample and reports fallback usage', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('Working together.', {
    headers: { 'X-Model-Used': 'backup' },
  }));
  vi.stubGlobal('fetch', fetcher);
  const result = await checkAnswer(model, 'test', new AbortController().signal);
  expect(result.sample).toBe('Working together.');
  expect(result.detail).toContain('Fallback backup');
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    model, sessionType: 'mock', responseStyle: 'short', question: expect.stringContaining('teamwork'),
  });
});

it.each([['', 200], ['[SKIP]', 200], ['failed', 503]] as const)('fails on unusable sample %s', async (body, status) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
  await expect(checkAnswer(model, '', new AbortController().signal)).rejects.toThrow();
});

it('does not pass live transcription on token issuance alone', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"token":"mock"}')));
  const close = vi.fn();
  vi.stubGlobal('WebSocket', class {
    static CLOSING = 2;
    readyState = 0;
    close = close;
  });
  const result = expect(checkTranscription('', new AbortController().signal)).rejects.toThrow('timed out');
  await vi.advanceTimersByTimeAsync(18000);
  await result;
  expect(close).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('releases the shared video if the user omitted tab audio', async () => {
  const stop = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia: async () => ({
    getAudioTracks: () => [], getTracks: () => [{ stop }],
  }) } });
  await expect(requestAudio('tab')).rejects.toThrow('Share tab audio');
  expect(stop).toHaveBeenCalledOnce();
});

it('releases a microphone granted after cancellation', async () => {
  const controller = new AbortController();
  const stop = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({
    getAudioTracks: () => [{ readyState: 'live' }], getTracks: () => [{ stop }], getVideoTracks: () => [],
  }) } });
  const result = checkAudio('mic', controller.signal, vi.fn());
  controller.abort();
  await expect(result).rejects.toThrow('cancelled');
  expect(stop).toHaveBeenCalledOnce();
});

it('explains blocked microphone access', async () => {
  vi.stubGlobal('navigator', { mediaDevices: {
    getUserMedia: async () => { throw new DOMException('blocked', 'NotAllowedError'); },
  } });
  await expect(checkAudio('mic', new AbortController().signal, vi.fn())).rejects.toThrow('Allow access');
});
