class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._outBuffer = new Int16Array(1600);
    this._outLen = 0;
    this._remainder = new Float32Array(0);
    this._nextPos = 0;
    this._sumSquares = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || input.length === 0) return true;

    const ratio = sampleRate / 16000;
    const combined = new Float32Array(this._remainder.length + input.length);
    combined.set(this._remainder, 0);
    combined.set(input, this._remainder.length);

    let pos = this._nextPos;

    while (pos + 1 < combined.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const sample = combined[idx] * (1 - frac) + combined[idx + 1] * frac;
      const clamped = Math.max(-1, Math.min(1, sample));

      this._sumSquares += clamped * clamped;
      this._outBuffer[this._outLen++] =
        clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);

      if (this._outLen === this._outBuffer.length) {
        const rms = Math.sqrt(this._sumSquares / this._outLen);
        const copy = this._outBuffer.slice();
        this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
        this._outLen = 0;
        this._sumSquares = 0;
      }

      pos += ratio;
    }

    const consumed = Math.min(Math.floor(pos), combined.length);
    this._remainder = combined.slice(consumed);
    this._nextPos = pos - consumed;

    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);
