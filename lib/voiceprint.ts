interface VoiceSample {
  spectralVector: number[];
  pitchHz: number;
  sampleCount: number;
}

export interface VoiceProfile extends VoiceSample {
  createdAt: number;
  samples?: VoiceSample[];
}

export interface VoiceClassification {
  isSpeech: boolean;
  speaker: 'ME' | 'INTERVIEWER' | 'UNKNOWN';
  confidence: number;
  pitchHz: number | null;
}

const BAND_FREQS = [
  250, 320, 400, 500, 630, 800, 1000, 1250,
  1600, 2000, 2500, 3150, 4000, 5000, 6000, 7200,
];

function computeRms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

function goertzelPower(samples: Float32Array, freq: number, sampleRate: number): number {
  const k = Math.round((samples.length * freq) / sampleRate);
  const omega = (2 * Math.PI * k) / samples.length;
  const coeff = 2 * Math.cos(omega);
  let q0 = 0;
  let q1 = 0;
  let q2 = 0;
  for (let i = 0; i < samples.length; i++) {
    q0 = coeff * q1 - q2 + samples[i];
    q2 = q1;
    q1 = q0;
  }
  return q1 * q1 + q2 * q2 - q1 * q2 * coeff;
}

function estimatePitchHz(samples: Float32Array, sampleRate: number): number | null {
  const minLag = Math.floor(sampleRate / 300); // 300 Hz
  const maxLag = Math.floor(sampleRate / 75);  // 75 Hz
  if (samples.length <= maxLag) return null;

  let zeroLag = 0;
  for (let i = 0; i < samples.length; i++) {
    zeroLag += samples[i] * samples[i];
  }
  if (zeroLag <= 1e-6) return null;

  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < samples.length - lag; i++) {
      sum += samples[i] * samples[i + lag];
    }
    const corr = sum / zeroLag;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestCorr < 0.42 || bestLag <= 0) return null;
  return sampleRate / bestLag;
}

function normalizeVector(vec: number[]): number[] {
  const mean = vec.reduce((a, b) => a + b, 0) / (vec.length || 1);
  const centered = vec.map((v) => v - mean);
  const norm = Math.sqrt(centered.reduce((a, b) => a + b * b, 0));
  if (norm <= 1e-8) return centered.map(() => 0);
  return centered.map((v) => v / norm);
}

export function extractVoiceFeatures(
  pcm: Int16Array,
  sampleRate = 16000,
  minimumRms = 0.015
): { spectralVector: number[]; pitchHz: number | null } | null {
  const rms = computeRms(pcm);
  if (rms < minimumRms) return null;

  const len = Math.min(pcm.length, 1024);
  const windowed = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (len - 1));
    windowed[i] = (pcm[i] / 32768) * w;
  }

  const rawBands = BAND_FREQS.map((freq) => {
    const power = goertzelPower(windowed, freq, sampleRate) / (len * len);
    return Math.log1p(power * 10000);
  });

  return {
    spectralVector: normalizeVector(rawBands),
    pitchHz: estimatePitchHz(windowed, sampleRate),
  };
}

type Features = NonNullable<ReturnType<typeof extractVoiceFeatures>>;

function summarize(features: Features[]): VoiceSample {
  const sumVec = new Array<number>(BAND_FREQS.length).fill(0);
  const pitches: number[] = [];
  let count = 0;

  for (const feat of features) {
    for (let i = 0; i < BAND_FREQS.length; i++) {
      sumVec[i] += feat.spectralVector[i];
    }
    if (feat.pitchHz !== null) {
      pitches.push(feat.pitchHz);
    }
    count++;
  }

  const avgVec = normalizeVector(sumVec.map((v) => v / count));
  pitches.sort((a, b) => a - b);
  const medianPitch =
    pitches.length > 0 ? pitches[Math.floor(pitches.length / 2)] : 140;

  return {
    spectralVector: avgVec,
    pitchHz: Math.round(medianPitch),
    sampleCount: count,
  };
}

export function buildVoiceProfile(chunks: Int16Array[], sampleRate = 16000): VoiceProfile | null {
  const features = chunks.map(chunk => extractVoiceFeatures(chunk, sampleRate))
    .filter((feat): feat is Features => !!feat);
  return features.length < 3 ? null : { ...summarize(features), createdAt: Date.now() };
}

export const voicePrompts = [
  'Introduce yourself naturally. Describe your role, what you work on and a project you enjoyed.',
  'Read at your usual pace. “When a project gets complicated, I break it into smaller steps. I test each change and share the results with my team.”',
  'Read a little more softly, as if answering a follow-up. “What did I learn? Asking questions early helped me catch mistakes and finish the work on time.”',
];

// Each worklet frame represents 100 ms. Count actual audio, not permission or setup time.
const framesPerPrompt = 100;
export const enrollmentFrames = framesPerPrompt * voicePrompts.length;

export class VoiceEnrollment {
  private sections = voicePrompts.map(() => [] as Features[]);
  private clipped = 0;
  private frames = 0;

  add(pcm: Int16Array) {
    if (this.frames >= enrollmentFrames) return this.frames;
    const section = this.sections[Math.floor(this.frames++ / framesPerPrompt)];
    let peaks = 0;
    for (const value of pcm) if (Math.abs(value) >= 32700) peaks++;
    if (peaks > pcm.length * 0.01) this.clipped++;
    else {
      const features = extractVoiceFeatures(pcm, 16000, 0.006);
      if (features?.pitchHz) section.push(features);
    }
    return this.frames;
  }

  finish(): VoiceProfile {
    if (this.frames < enrollmentFrames) throw new Error('Recording interrupted. Please retry.');
    if (this.clipped > enrollmentFrames * 0.1) throw new Error('Audio distorted. Move a little farther from the microphone and retry.');
    const weak = this.sections.findIndex(section => section.length < 20);
    if (weak !== -1) throw new Error(`Too little clear speech in part ${weak + 1}. Retry in a quiet room and speak throughout each part.`);
    return { ...summarize(this.sections.flat()), createdAt: Date.now(), samples: this.sections.map(summarize) };
  }
}

function similarity(feat: Features, profile: VoiceSample) {
  const dot = feat.spectralVector.reduce((sum, value, i) => sum + value * (profile.spectralVector[i] ?? 0), 0);
  const spectral = Math.max(0, Math.min(1, (dot + 1) / 2));
  if (!feat.pitchHz || !profile.pitchHz) return spectral;
  const distance = Math.abs(feat.pitchHz - profile.pitchHz) / profile.pitchHz;
  return spectral * 0.7 + Math.max(0, 1 - distance * 1.4) * 0.3;
}

export function classifySpeakerChunk(
  pcm: Int16Array,
  profile: VoiceProfile | null,
  threshold = 0.72,
  sampleRate = 16000
): VoiceClassification {
  // Live audio already passed the room noise gate. Keep enrollment stricter.
  const feat = extractVoiceFeatures(pcm, sampleRate, 0.0029);
  if (!feat) {
    return { isSpeech: false, speaker: 'UNKNOWN', confidence: 0, pitchHz: null };
  }

  if (!profile) {
    return {
      isSpeech: true,
      speaker: 'INTERVIEWER',
      confidence: 0.5,
      pitchHz: feat.pitchHz,
    };
  }

  const overall = similarity(feat, profile);
  let score = overall;
  // Require support from the overall profile even for a close reading-style match.
  for (const sample of profile.samples ?? []) {
    score = Math.max(score, 0.5 * overall + 0.5 * similarity(feat, sample));
  }

  return {
    isSpeech: true,
    speaker: score >= threshold ? 'ME' : 'INTERVIEWER',
    confidence: Number(score.toFixed(3)),
    pitchHz: feat.pitchHz,
  };
}
