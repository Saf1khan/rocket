import { aiFetch } from './ai-fetch';
import type { LiveTranscriptEvent } from './question-gate';

export interface LiveSessionCallbacks {
  onTranscript: (event: LiveTranscriptEvent) => void;
  onStatusChange: (
    status: 'connecting' | 'listening' | 'reconnecting' | 'stopped' | 'error',
    detail?: string
  ) => void;
}

export interface ParsedLiveMessage {
  setupComplete?: boolean;
  goAway?: boolean;
  transcriptEvent?: LiveTranscriptEvent;
}

export function buildSetupMessage(
  customVocabulary: string[],
  model = 'models/gemini-transcribe-live-1'
) {
  return {
    setup: {
      model,
      generationConfig: {
        responseModalities: ['TEXT'],
      },
      inputAudioTranscription: {
        mode: 'SMART',
        customVocabulary: customVocabulary.slice(0, 1000),
      },
    },
  };
}

export function parseLiveServerMessage(rawJson: string): ParsedLiveMessage {
  const data = JSON.parse(rawJson) as {
    setupComplete?: Record<string, unknown>;
    goAway?: Record<string, unknown>;
    serverContent?: {
      turnComplete?: boolean;
      interimInputTranscription?: { text?: string };
      inputTranscription?: { text?: string; finished?: boolean };
    };
  };

  if (data.setupComplete) {
    return { setupComplete: true };
  }

  if (data.goAway) {
    return { goAway: true };
  }

  const sc = data.serverContent;
  if (!sc) return {};

  const event: LiveTranscriptEvent = {};
  if (typeof sc.interimInputTranscription?.text === 'string') {
    event.interimText = sc.interimInputTranscription.text;
  }
  if (typeof sc.inputTranscription?.text === 'string') {
    event.cumulativeTurnText = sc.inputTranscription.text;
  }
  if (sc.turnComplete || sc.inputTranscription?.finished) {
    event.turnComplete = true;
  }

  if (
    event.interimText === undefined &&
    event.cumulativeTurnText === undefined &&
    !event.turnComplete
  ) {
    return {};
  }

  return { transcriptEvent: event };
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const SESSION_REFRESH_MS = 8 * 60 * 1000 + 45 * 1000;
const MAX_TRANSIENT_RETRIES = 4;
const TRANSIENT_CLOSE_CODES = new Set([1000, 1001, 1006, 1011, 1012, 1013]);
const LIVE_TRANSCRIBE_MODELS = [
  'models/gemini-transcribe-live-1',
  'models/gemini-3.5-transcribe-live',
];

export class GeminiLiveTranscriber {
  private ws: WebSocket | null = null;
  private isReady = false;
  private stopped = false;
  private attempt?: AbortController;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private turnTimer?: ReturnType<typeof setTimeout>;
  private buffered: { pcm: ArrayBuffer; time: number }[] = [];
  private retryCount = 0;
  private modelIdx = 0;
  private fallbackRec: { stop: () => void } | null = null;
  private customVocabulary: string[];
  private byokKey?: string;
  private callbacks: LiveSessionCallbacks;

  constructor(
    customVocabulary: string[],
    callbacks: LiveSessionCallbacks,
    byokKey?: string,
    private readonly source: 'mic' | 'tab' = 'mic'
  ) {
    this.customVocabulary = customVocabulary;
    this.callbacks = callbacks;
    this.byokKey = byokKey?.trim() || undefined;
  }

  async start(): Promise<void> {
    if (this.attempt || this.retryTimer || this.fallbackRec) return;
    this.stopped = false;
    this.retryCount = 0;
    await this.connect(false);
  }

  private startBrowserFallback(reason: string): boolean {
    if (this.source === 'tab') return false;
    if (this.stopped || typeof window === 'undefined') return false;
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: ((e: {
          resultIndex: number;
          results: ArrayLike<{
            isFinal: boolean;
            0: { transcript: string };
          }>;
        }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: ((e: {
          resultIndex: number;
          results: ArrayLike<{
            isFinal: boolean;
            0: { transcript: string };
          }>;
        }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return false;

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (evt) => {
        if (this.stopped || this.fallbackRec !== rec) return;
        let interim = '';
        let finalText = '';
        // Unchanged partials before resultIndex still belong to the current phrase.
        for (let i = 0; i < evt.results.length; i++) {
          const res = evt.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            if (i >= evt.resultIndex) finalText += `${text} `;
          } else {
            interim += `${text} `;
          }
        }
        if (finalText.trim()) {
          this.callbacks.onTranscript({
            cumulativeTurnText: finalText.trim(),
            turnComplete: true,
          });
        }
        if (interim.trim() || !finalText.trim()) {
          this.callbacks.onTranscript({ interimText: interim.trim() });
        }
      };

      rec.onerror = () => {
        // ignore transient browser speech errors
      };

      rec.onend = () => {
        if (!this.stopped && this.fallbackRec === rec) {
          try {
            rec.start();
          } catch {
            this.fallbackRec = null;
            this.callbacks.onStatusChange('error', 'Browser speech stopped. Restart listening.');
          }
        }
      };

      rec.start();
      this.fallbackRec = rec;
      this.callbacks.onStatusChange(
        'listening',
        `Gemini Live busy (${reason}) — switched to Browser Speech backup`
      );
      return true;
    } catch {
      return false;
    }
  }

  private disconnect() {
    clearTimeout(this.turnTimer);
    this.turnTimer = undefined;
    this.attempt?.abort();
    this.attempt = undefined;
    this.isReady = false;
    const socket = this.ws;
    this.ws = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000);
  }

  private recover(reason: string, retry = true) {
    this.disconnect();
    if (this.stopped) return;
    if (!retry || this.retryCount >= MAX_TRANSIENT_RETRIES) {
      this.buffered = [];
      if (!retry || !this.startBrowserFallback(reason)) {
        this.stopped = true;
        this.callbacks.onStatusChange('error', reason);
      }
      return;
    }

    const delay = Math.min(6000, 800 * 2 ** this.retryCount++);
    this.modelIdx = (this.modelIdx + 1) % LIVE_TRANSCRIBE_MODELS.length;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.connect(true);
    }, delay);
    this.callbacks.onStatusChange('reconnecting',
      `Reconnecting (${this.retryCount}/${MAX_TRANSIENT_RETRIES})…`);
  }

  private async connect(reconnecting: boolean) {
    if (this.stopped) return;
    this.disconnect();
    const attempt = new AbortController();
    this.attempt = attempt;
    const { signal } = attempt;
    const timeout = setTimeout(() => this.recover('Live connection timed out'), 12_000);
    signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    this.callbacks.onStatusChange(reconnecting ? 'reconnecting' : 'connecting');

    try {
      const headers: Record<string, string> = {};
      if (this.byokKey) headers['x-gemini-key'] = this.byokKey;
      const res = await aiFetch('/api/token', { method: 'POST', headers, signal });
      const data = await res.json() as { token?: string; error?: string; code?: string };
      if (signal.aborted) return;
      if (!res.ok || !data.token) {
        this.recover(data.error || 'Failed to mint live transcription token',
          res.status >= 500 || (res.status === 429 && data.code !== 'CREDIT_LIMIT') || res.status === 408);
        return;
      }

      const socket = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(data.token)}`);
      this.ws = socket;
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => {
        if (signal.aborted) return;
        socket.send(JSON.stringify(buildSetupMessage(this.customVocabulary, LIVE_TRANSCRIBE_MODELS[this.modelIdx])));
      };
      socket.onerror = () => {
        if (!signal.aborted) this.recover('Live connection failed');
      };
      socket.onclose = ({ code, reason }) => {
        if (signal.aborted) return;
        this.recover(`Live stream closed (${code})`, TRANSIENT_CLOSE_CODES.has(code) ||
          /high demand|unavailable|try again|overloaded/i.test(reason));
      };
      let readyAt = 0;
      socket.onmessage = async ({ data }) => {
        if (signal.aborted) return;
        try {
          const raw = data instanceof Blob ? await data.text() :
            data instanceof ArrayBuffer ? new TextDecoder().decode(data) : String(data);
          if (signal.aborted) return;
          const message = parseLiveServerMessage(raw);
          if (message.goAway) {
            if (this.isReady && Date.now() - readyAt >= 30_000) void this.connect(true);
            else this.recover('Live session unavailable');
            return;
          }
          if (message.setupComplete && !this.isReady) {
            clearTimeout(timeout);
            readyAt = Date.now();
            this.isReady = true;
            this.monitor(signal);
            const frames = this.buffered;
            this.buffered = [];
            for (const frame of frames) {
              if (Date.now() - frame.time <= 5000) this.sendPcmChunk(frame.pcm);
            }
            this.callbacks.onStatusChange('listening', '');
          }
          if (message.transcriptEvent && this.isReady) {
            const event = message.transcriptEvent;
            const hasText = Boolean(event.interimText?.trim() || event.cumulativeTurnText?.trim());
            // A second empty completion must not consume the next speaker's votes.
            if (event.turnComplete && !hasText && !this.turnTimer) return;
            if (hasText) this.unansweredSince = undefined;
            if (event.turnComplete) {
              clearTimeout(this.turnTimer);
              this.turnTimer = undefined;
            } else if (hasText) {
              this.armTurnEnd();
            }
            this.callbacks.onTranscript(event);
          }
        } catch (error) {
          console.error('Failed to parse live message:', error);
        }
      };
    } catch {
      if (!signal.aborted) this.recover('Could not connect to live transcription');
    }
  }

  private unansweredSince?: number;
  private lastAudio = 0;

  // The audio gate stops sending after 600 ms of quiet. If the provider never
  // signals completion, close the draft after another quiet interval. Neither
  // a pause in partials alone nor a pause in audio alone should end a turn.
  private armTurnEnd() {
    clearTimeout(this.turnTimer);
    this.turnTimer = setTimeout(() => {
      this.turnTimer = undefined;
      this.callbacks.onTranscript({ turnComplete: true });
    }, 650);
  }

  private monitor(signal: AbortSignal) {
    this.unansweredSince = undefined;
    const stable = setTimeout(() => { this.retryCount = 0; }, 30_000);
    const refresh = setTimeout(() => { void this.connect(true); }, SESSION_REFRESH_MS);
    const watchdog = setInterval(() => {
      const now = Date.now();
      if (this.unansweredSince !== undefined && now - this.unansweredSince >= 15_000 &&
          now - this.lastAudio < 3000) {
        this.recover('Transcription stopped responding');
      }
    }, 2000);
    signal.addEventListener('abort', () => {
      clearTimeout(stable);
      clearTimeout(refresh);
      clearInterval(watchdog);
    }, { once: true });
  }

  sendPcmChunk(pcm: ArrayBuffer) {
    if (this.stopped || this.fallbackRec) return;
    const now = Date.now();
    if (!this.isReady || this.ws?.readyState !== WebSocket.OPEN) {
      // Worklet frames are 100 ms each. Bound both memory and replay age.
      if (this.buffered.length >= 50) this.buffered.shift();
      this.buffered.push({ pcm, time: now });
      return;
    }
    if (this.turnTimer) this.armTurnEnd();
    if (now - this.lastAudio > 3000) this.unansweredSince = undefined;
    this.unansweredSince ??= now;
    this.lastAudio = now;
    this.ws.send(JSON.stringify({
      realtimeInput: { audio: { data: arrayBufferToBase64(pcm), mimeType: 'audio/pcm;rate=16000' } },
    }));
  }

  stop() {
    this.stopped = true;
    this.disconnect();
    this.buffered = [];
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    const rec = this.fallbackRec;
    this.fallbackRec = null;
    try { rec?.stop(); } catch { /* Already stopped by browser. */ }
    this.callbacks.onStatusChange('stopped');
  }
}
