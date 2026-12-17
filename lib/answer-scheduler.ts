import { normalizeText } from './question-gate';

type Job = {
  turn: number;
  manual: boolean;
  run: (signal: AbortSignal) => Promise<void>;
};

export class AnswerScheduler {
  private active?: AbortController;
  private running?: Job;
  private pending: Job[] = [];
  private last?: { turn: number; key: string; time: number };
  turn = 0;

  submit(question: string, run: Job['run'], manual = false) {
    // SMART often adds commas and terminal punctuation to an already answered draft.
    const key = normalizeText(question).replace(/,(?=\s)|[.!?]+$/g, '');
    const time = Date.now();
    const turn = this.turn;
    if (manual) {
      this.stop();
    } else if (this.last?.key === key &&
      (this.last.turn === turn || time - this.last.time < 1500)) {
      return;
    }
    if (!manual && this.running?.turn === turn && !this.running.manual) {
      this.active?.abort();
      this.active = undefined;
      this.running = undefined;
    }
    this.last = { turn, key, time };
    // A revised transcript replaces only the waiting draft for its own turn.
    const waiting = this.pending.find(job => job.turn === turn);
    if (waiting) waiting.run = run;
    else this.pending.push({ turn, run, manual });
    if (!this.active) return this.drain();
  }

  private async drain() {
    while (this.pending.length) {
      const job = this.pending.shift()!;
      const controller = new AbortController();
      this.active = controller;
      this.running = job;
      try {
        await job.run(controller.signal);
      } finally {
        if (this.active === controller) {
          this.active = undefined;
          this.running = undefined;
        }
      }
      if (controller.signal.aborted) return;
    }
  }

  interrupt(includeCurrent: boolean) {
    const target = this.last?.turn;
    if (target === undefined || (!includeCurrent && target === this.turn)) return false;
    this.pending = this.pending.filter(job => job.turn !== target);
    if (this.running?.turn !== target || this.running.manual) return false;
    this.stop();
    return true;
  }

  stop() {
    this.active?.abort();
    this.active = undefined;
    this.running = undefined;
    this.pending = [];
    this.last = undefined;
  }
}
