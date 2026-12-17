import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GeminiLiveTranscriber } from '@/lib/live-transcribe';
import { InterviewerChannel } from '@/lib/interviewer-channel';
import { INITIAL_TRANSCRIPT_STATE, QuestionDetector } from '@/lib/question-gate';

const sockets: Socket[] = [];
class Socket {
  static OPEN = 1;
  static CLOSING = 2;
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  onopen!: () => void;
  onmessage!: (event: { data: string }) => Promise<void>;
  onclose!: (event: { code: number; reason: string }) => void;
  constructor() { sockets.push(this); }
  ready() {
    this.onopen();
    return this.onmessage({ data: '{"setupComplete":{}}' });
  }
}

const token = vi.fn();
const onStatusChange = vi.fn();
const onTranscript = vi.fn();
const frame = (n: number) => Uint8Array.of(n).buffer;
let live: GeminiLiveTranscriber;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sockets.length = 0;
  token.mockResolvedValue({ ok: true, json: async () => ({ token: 'test' }) });
  vi.stubGlobal('fetch', token);
  vi.stubGlobal('WebSocket', Socket);
  live = new GeminiLiveTranscriber([], { onStatusChange, onTranscript }, undefined, 'tab');
});

afterEach(() => {
  live.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([1000, 1011])('recovers from close %i and replays only fresh audio once', async code => {
  await live.start();
  live.sendPcmChunk(frame(0));
  await vi.advanceTimersByTimeAsync(5100);
  await sockets[0].ready();
  expect(sockets[0].send).toHaveBeenCalledTimes(1);
  sockets[0].onclose({ code, reason: '' });
  live.sendPcmChunk(frame(1));
  await vi.advanceTimersByTimeAsync(800);
  live.sendPcmChunk(frame(2));
  await sockets[1].ready();
  expect(sockets[1].send.mock.calls[0][0]).toContain('gemini-3.5-transcribe-live');
  expect(sockets[1].send.mock.calls.slice(1).map(([raw]) =>
    JSON.parse(raw).realtimeInput.audio.data)).toEqual(['AQ==', 'Ag==']);
  await sockets[0].onmessage({ data: '{"serverContent":{"turnComplete":true}}' });
  expect(onTranscript).not.toHaveBeenCalled();
});

it('accepts the second question after reading aloud with a missing end marker and late completion', async () => {
  const channel = new InterviewerChannel();
  const detector = new QuestionDetector();
  const questions: string[] = [];
  const answer = 'I handled payments using a queue.';
  let history = INITIAL_TRANSCRIPT_STATE;
  let votes: ('ME' | 'INTERVIEWER')[] = [];
  live = new GeminiLiveTranscriber([], {
    onStatusChange,
    onTranscript(event) {
      const result = channel.update(history, event, { enrolled: true, votes, answers: [answer], paused: false });
      history = result.visible;
      if (result.turn?.speaker === 'INTERVIEWER') questions.push(detector.detect(result.turn.text, true).question);
      if (event.turnComplete) votes = [];
    },
  });
  await live.start();
  await sockets[0].ready();
  const message = (serverContent: object) => sockets[0].onmessage({ data: JSON.stringify({ serverContent }) });
  votes = ['INTERVIEWER', 'INTERVIEWER', 'INTERVIEWER'];
  await message({ inputTranscription: { text: 'How did you handle payments?', finished: true } });
  expect(questions).toHaveLength(1);
  votes = ['ME', 'ME', 'ME'];
  await message({ interimInputTranscription: { text: answer } });
  await vi.advanceTimersByTimeAsync(500);
  live.sendPcmChunk(frame(1));
  await vi.advanceTimersByTimeAsync(500);
  expect(votes).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(150);
  expect(votes).toHaveLength(0);
  votes = ['INTERVIEWER', 'INTERVIEWER', 'INTERVIEWER'];
  await message({ turnComplete: true });
  await message({ inputTranscription: { text: 'Why a queue?' }, turnComplete: true });
  expect(questions).toEqual(['How did you handle payments?', 'Why a queue?']);
  expect(history.committedTurns.map(t => t.text)).toEqual(questions);
});

it('cancels the quiet fallback on stop', async () => {
  await live.start();
  await sockets[0].ready();
  await sockets[0].onmessage({ data: '{"serverContent":{"inputTranscription":{"text":"Why?"}}}' });
  live.stop();
  await vi.advanceTimersByTimeAsync(2000);
  expect(onTranscript).toHaveBeenCalledOnce();
});

it('times out stalled setup and cancels pending retries on stop', async () => {
  await live.start();
  await vi.advanceTimersByTimeAsync(12000);
  expect(sockets[0].close).toHaveBeenCalled();
  live.stop();
  await vi.advanceTimersByTimeAsync(60000);
  expect(token).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('retries initial token network failures but stops on auth errors', async () => {
  token.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) });
  await live.start();
  await vi.advanceTimersByTimeAsync(30000);
  expect(token).toHaveBeenCalledTimes(2);
  expect(onStatusChange).toHaveBeenLastCalledWith('error', 'Unauthorized');
});

it('ignores long silence and recovers from sustained unanswered speech', async () => {
  await live.start();
  await sockets[0].ready();
  await vi.advanceTimersByTimeAsync(60000);
  expect(token).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 17; i++) {
    live.sendPcmChunk(frame(i));
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(token).toHaveBeenCalledTimes(2);
});

it('rotates on schedule and aborts the replacement token request on stop', async () => {
  await live.start();
  await sockets[0].ready();
  token.mockImplementationOnce(() => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(525000);
  expect(sockets[0].close).toHaveBeenCalledOnce();
  live.stop();
  expect(token.mock.calls[1][1].signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps browser partials following a final phrase and preserves unchanged words', async () => {
  let emit!: (event: object) => void;
  class SpeechRecognition {
    onresult!: typeof emit;
    start() { emit = this.onresult; }
    stop() {}
  }
  vi.stubGlobal('window', { SpeechRecognition });
  live = new GeminiLiveTranscriber([], { onStatusChange, onTranscript });
  await live.start();
  for (const delay of [800, 1600, 3200, 6000, 6000]) {
    const socket = sockets.at(-1)!;
    await socket.ready();
    socket.onclose({ code: 1011, reason: '' });
    await vi.advanceTimersByTimeAsync(delay);
  }
  const results = [
    { isFinal: true, 0: { transcript: 'First question?' } },
    { isFinal: false, 0: { transcript: 'What about' } },
  ];
  emit({ resultIndex: 0, results });
  emit({ resultIndex: 2, results: [...results, { isFinal: false, 0: { transcript: 'Redis?' } }] });
  expect(onTranscript.mock.calls).toEqual([
    [{ cumulativeTurnText: 'First question?', turnComplete: true }],
    [{ interimText: 'What about' }],
    [{ interimText: 'What about Redis?' }],
  ]);
});

it('bounds repeated short sessions and never uses the mic for tab fallback', async () => {
  const speech = vi.fn();
  vi.stubGlobal('window', { SpeechRecognition: speech });
  await live.start();
  for (const delay of [800, 1600, 3200, 6000, 6000]) {
    const socket = sockets.at(-1)!;
    await socket.ready();
    socket.onclose({ code: 1011, reason: '' });
    await vi.advanceTimersByTimeAsync(delay);
  }
  expect(sockets).toHaveLength(5);
  expect(speech).not.toHaveBeenCalled();
  expect(onStatusChange).toHaveBeenLastCalledWith('error', expect.any(String));
});
