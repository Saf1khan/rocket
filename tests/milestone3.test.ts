import { describe, it, expect } from 'vitest';
import {
  buildVoiceProfile,
  classifySpeakerChunk,
} from '@/lib/voiceprint';
import { shouldTriggerAnswer } from '@/lib/question-gate';

function makeHarmonicVoiceChunk(f0Hz: number, tilt: number, len = 1600): Int16Array {
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / 16000;
    const wave =
      0.5 * Math.sin(2 * Math.PI * f0Hz * t) +
      tilt * Math.sin(2 * Math.PI * f0Hz * 3 * t) +
      (1 - tilt) * 0.4 * Math.sin(2 * Math.PI * 1600 * t);
    out[i] = Math.round(wave * 10000);
  }
  return out;
}

describe('voiceprint enrollment and speaker classification', () => {
  it('recognizes enrolled voice as ME and distinct speaker as INTERVIEWER', () => {
    const myChunks = [
      makeHarmonicVoiceChunk(130, 0.7),
      makeHarmonicVoiceChunk(132, 0.7),
      makeHarmonicVoiceChunk(128, 0.7),
      makeHarmonicVoiceChunk(131, 0.7),
    ];

    const profile = buildVoiceProfile(myChunks);
    expect(profile).not.toBeNull();

    const sameSpeaker = classifySpeakerChunk(
      makeHarmonicVoiceChunk(131, 0.7),
      profile,
      0.72
    );
    expect(sameSpeaker.isSpeech).toBe(true);
    expect(sameSpeaker.speaker).toBe('ME');

    const otherSpeaker = classifySpeakerChunk(
      makeHarmonicVoiceChunk(240, 0.1),
      profile,
      0.72
    );
    expect(otherSpeaker.isSpeech).toBe(true);
    expect(otherSpeaker.speaker).toBe('INTERVIEWER');
  });

  it('ignores silent frames cleanly', () => {
    const silence = new Int16Array(1600);
    const res = classifySpeakerChunk(silence, null);
    expect(res.isSpeech).toBe(false);
    expect(res.speaker).toBe('UNKNOWN');
  });

  it('recognizes quiet enrolled speech without lowering enrollment quality', () => {
    const loud = makeHarmonicVoiceChunk(130, 0.7);
    const quiet = loud.map(value => Math.round(value / 32));
    const profile = buildVoiceProfile([loud, loud, loud, loud]);
    expect(buildVoiceProfile([quiet, quiet, quiet, quiet])).toBeNull();
    expect(classifySpeakerChunk(quiet, profile).speaker).toBe('ME');
    const other = makeHarmonicVoiceChunk(240, 0.1).map(value => Math.round(value / 32));
    expect(classifySpeakerChunk(other, profile).speaker).toBe('INTERVIEWER');
  });
});

describe('auto-answer question gate improvements', () => {
  it('triggers on direct technical prompts even without question marks', () => {
    expect(shouldTriggerAnswer('Design a rate limiter')).toBe(true);
    expect(shouldTriggerAnswer('Explain CAP theorem')).toBe(true);
    expect(shouldTriggerAnswer('Hello one two three.')).toBe(false);
  });
});
