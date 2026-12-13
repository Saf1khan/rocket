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

export function buildSetupMessage(customVocabulary: string[]) {
  return {
    setup: {
      model: 'models/gemini-transcribe-live-1',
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

export class GeminiLiveTranscriber {
  private ws: WebSocket | null = null;
  private isReady = false;
  private stopped = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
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
    await this.connect(false);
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
      nextWs.send(JSON.stringify(buildSetupMessage(this.customVocabulary)));
    };

    nextWs.onmessage = async (evt) => {
      try {
        const raw =
          evt.data instanceof Blob ? await evt.data.text() : String(evt.data);
        const parsed = parseLiveServerMessage(raw);

        if (parsed.setupComplete) {
          this.isReady = true;
          this.callbacks.onStatusChange('listening');
          if (previousWs && previousWs !== nextWs) {
            try {
              previousWs.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
              previousWs.close(1000, 'Session rotated');
            } catch {
              // ignore cleanup errors
            }
          }
          this.scheduleRefresh();
          return;
        }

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
      if (!this.stopped) {
        this.callbacks.onStatusChange('error', 'WebSocket connection error');
      }
    };

    nextWs.onclose = (evt) => {
      if (!this.stopped && this.ws === nextWs && evt.code !== 1000) {
        this.callbacks.onStatusChange(
          'error',
          `Live stream closed (${evt.code}${evt.reason ? `: ${evt.reason}` : ''})`
        );
      }
    };
  }

  private scheduleRefresh() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      if (!this.stopped) {
        this.connect(true).catch((err) => {
          this.callbacks.onStatusChange(
            'error',
            err instanceof Error ? err.message : 'Reconnect failed'
          );
        });
      }
    }, SESSION_REFRESH_MS);
  }

  sendPcmChunk(pcmBuffer: ArrayBuffer) {
    if (!this.ws || !this.isReady || this.ws.readyState !== WebSocket.OPEN) return;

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
