import { describe, it, expect } from 'vitest';
import {
  buildSetupMessage,
  parseLiveServerMessage,
  arrayBufferToBase64,
} from '@/lib/live-transcribe';

describe('buildSetupMessage (gemini-transcribe-live-1)', () => {
  it('builds valid v1beta setup payload with SMART mode and caps vocab at 1000', () => {
    const vocab = Array.from({ length: 1100 }, (_, i) => `Skill${i}`);
    const payload = buildSetupMessage(vocab);

    expect(payload.setup.model).toBe('models/gemini-transcribe-live-1');
    expect(payload.setup.generationConfig.responseModalities).toEqual(['TEXT']);
    expect(payload.setup.inputAudioTranscription.mode).toBe('SMART');
    expect(payload.setup.inputAudioTranscription.customVocabulary).toHaveLength(1000);
  });
});

describe('parseLiveServerMessage', () => {
  it('parses setupComplete, interim, cumulative SMART updates, and turnComplete', () => {
    expect(parseLiveServerMessage(JSON.stringify({ setupComplete: {} }))).toEqual({
      setupComplete: true,
    });

    expect(parseLiveServerMessage(JSON.stringify({ goAway: {} }))).toEqual({
      goAway: true,
    });

    const interim = parseLiveServerMessage(
      JSON.stringify({
        serverContent: {
          interimInputTranscription: { text: 'Tell me about' },
        },
      })
    );
    expect(interim.transcriptEvent).toEqual({ interimText: 'Tell me about' });

    const finalTurn = parseLiveServerMessage(
      JSON.stringify({
        serverContent: {
          inputTranscription: { text: 'Tell me about Kafka scaling.' },
          turnComplete: true,
        },
      })
    );
    expect(finalTurn.transcriptEvent).toEqual({
      cumulativeTurnText: 'Tell me about Kafka scaling.',
      turnComplete: true,
    });
  });
});

describe('arrayBufferToBase64', () => {
  it('encodes binary PCM Int16 bytes cleanly', () => {
    const pcm = new Int16Array([0, 1024, -1024]);
    const b64 = arrayBufferToBase64(pcm.buffer);
    expect(typeof b64).toBe('string');
    expect(b64.length).toBeGreaterThan(0);
    const decoded = Buffer.from(b64, 'base64');
    expect(decoded.byteLength).toBe(6);
  });
});
