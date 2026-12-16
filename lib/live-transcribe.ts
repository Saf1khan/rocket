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
      inputTranscription?: { text?: string };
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
  if (sc.turnComplete) {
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
const TRANSIENT_CLOSE_CODES = new Set([1001, 1006, 1011, 1012, 1013]);
const LIVE_TRANSCRIBE_MODELS = [
  'models/gemini-transcribe-live-1',
  'models/gemini-3.5-transcribe-live',
];

export class GeminiLiveTranscriber {
  private ws: WebSocket | null = null;
  private isReady = false;
  private stopped = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastServerMsgMs = 0;
  private lastAudioSentMs = 0;
  private retryCount = 0;
  private modelIdx = 0;
  private fallbackRec: { stop: () => void } | null = null;
  private customVocabulary: string[];
  private byokKey?: string;
  private callbacks: LiveSessionCallbacks;

  constructor(
    customVocabulary: string[],
    callbacks: LiveSessionCallbacks,
    byokKey?: string
  ) {
    this.customVocabulary = customVocabulary;
    this.callbacks = callbacks;
    this.byokKey = byokKey?.trim() || undefined;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.retryCount = 0;
    await this.connect(false);
  }

  private startBrowserFallback(reason: string): boolean {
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
        let interim = '';
        let finalText = '';
        for (let i = evt.resultIndex; i < evt.results.length; i++) {
          const res = evt.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            finalText += `${text} `;
          } else {
            interim += `${text} `;
          }
        }
        if (interim.trim()) {
          this.callbacks.onTranscript({ interimText: interim.trim() });
        }
        if (finalText.trim()) {
          this.callbacks.onTranscript({
            cumulativeTurnText: finalText.trim(),
            turnComplete: true,
          });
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
            // ignore restart errors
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

  private scheduleRetry(reason: string) {
    if (this.stopped) return;
    if (this.retryCount >= MAX_TRANSIENT_RETRIES) {
      if (!this.startBrowserFallback(reason)) {
        this.callbacks.onStatusChange('error', reason);
      }
      return;
    }

    const delayMs = Math.min(6000, 800 * Math.pow(2, this.retryCount));
    this.retryCount += 1;
    this.modelIdx = (this.modelIdx + 1) % LIVE_TRANSCRIBE_MODELS.length;
    this.callbacks.onStatusChange(
      'reconnecting',
      `Live model busy — switching & reconnecting (${this.retryCount}/${MAX_TRANSIENT_RETRIES})...`
    );

    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (!this.stopped) {
        this.connect(true).catch((err) => {
          this.scheduleRetry(
            err instanceof Error ? err.message : 'Reconnect failed'
          );
        });
      }
    }, delayMs);
  }

  private async connect(isReconnect: boolean): Promise<void> {
    if (this.stopped) return;

    this.callbacks.onStatusChange(isReconnect ? 'reconnecting' : 'connecting');

    const headers: Record<string, string> = {};
    if (this.byokKey) {
      headers['x-gemini-key'] = this.byokKey;
    }

    const res = await fetch('/api/token', { method: 'POST', headers });
    const data = (await res.json()) as { token?: string; error?: string };

    if (!res.ok || !data.token) {
      throw new Error(data.error || 'Failed to mint live transcription token');
    }

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(
      data.token
    )}`;

    const previousWs = this.ws;
    const nextWs = new WebSocket(wsUrl);
    this.ws = nextWs;
    this.isReady = false;

    nextWs.onopen = () => {
      const model = LIVE_TRANSCRIBE_MODELS[this.modelIdx] ?? LIVE_TRANSCRIBE_MODELS[0];
      nextWs.send(JSON.stringify(buildSetupMessage(this.customVocabulary, model)));
    };

    nextWs.onmessage = async (evt) => {
      try {
        const raw =
          evt.data instanceof Blob ? await evt.data.text() : String(evt.data);
        const parsed = parseLiveServerMessage(raw);

        if (parsed.setupComplete) {
          this.isReady = true;
          this.retryCount = 0;
          this.lastServerMsgMs = Date.now();
          this.callbacks.onStatusChange('listening', '');
          if (previousWs && previousWs !== nextWs) {
            try {
              previousWs.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
              previousWs.close(1000, 'Session rotated');
            } catch {
              // ignore cleanup errors
            }
          }
          this.scheduleRefresh();
          this.startWatchdog();
          return;
        }

        this.lastServerMsgMs = Date.now();

        if (parsed.goAway && !this.stopped) {
          await this.connect(true);
          return;
        }

        if (parsed.transcriptEvent) {
          this.callbacks.onTranscript(parsed.transcriptEvent);
        }
      } catch (err) {
        console.error('Failed to parse live message:', err);
      }
    };

    nextWs.onerror = () => {
      if (!this.stopped && this.ws === nextWs) {
        this.callbacks.onStatusChange('reconnecting', 'WebSocket hiccup — retrying...');
      }
    };

    nextWs.onclose = (evt) => {
      if (this.stopped || this.ws !== nextWs || evt.code === 1000) return;

      const reason = `Live stream closed (${evt.code}${evt.reason ? `: ${evt.reason}` : ''})`;
      const isTransient =
        TRANSIENT_CLOSE_CODES.has(evt.code) ||
        /high demand|unavailable|try again|overloaded/i.test(evt.reason || '');

      if (isTransient) {
        this.scheduleRetry(reason);
      } else {
        this.callbacks.onStatusChange('error', reason);
      }
    };
  }

  private startWatchdog() {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (this.stopped || !this.isReady) return;
      const now = Date.now();
      // If we actively sent speech in the last 15s but heard nothing from server for >45s, socket is stale.
      if (
        this.lastAudioSentMs > 0 &&
        now - this.lastAudioSentMs < 15_000 &&
        now - this.lastServerMsgMs > 45_000
      ) {
        this.lastServerMsgMs = now;
        this.connect(true).catch((err) => {
          this.scheduleRetry(
            err instanceof Error ? err.message : 'Watchdog reconnect failed'
          );
        });
      }
    }, 10_000);
  }

  private scheduleRefresh() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (!this.stopped) {
        this.connect(true).catch((err) => {
          this.scheduleRetry(
            err instanceof Error ? err.message : 'Reconnect failed'
          );
        });
      }
    }, SESSION_REFRESH_MS);
  }

  sendPcmChunk(pcmBuffer: ArrayBuffer) {
    if (!this.ws || !this.isReady || this.ws.readyState !== WebSocket.OPEN) return;
    this.lastAudioSentMs = Date.now();

    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: arrayBufferToBase64(pcmBuffer),
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      })
    );
  }

  stop() {
    this.stopped = true;
    this.isReady = false;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.fallbackRec) {
      try {
        this.fallbackRec.stop();
      } catch {
        // ignore
      }
      this.fallbackRec = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
        }
        this.ws.close(1000, 'Stopped by user');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange('stopped');
  }
}
