class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private getContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx?.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainPeak = 0.08,
    delay = 0,
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  diceRoll() {
    this.playTone(210, 0.06, 'triangle', 0.07, 0);
    this.playTone(280, 0.06, 'triangle', 0.07, 0.07);
    this.playTone(240, 0.08, 'triangle', 0.08, 0.14);
    this.playTone(340, 0.09, 'sine', 0.06, 0.22);
  }

  cashChime() {
    this.playTone(587.33, 0.11, 'sine', 0.07, 0);
    this.playTone(880, 0.18, 'sine', 0.07, 0.08);
  }

  purchase() {
    this.playTone(523.25, 0.1, 'triangle', 0.08, 0);
    this.playTone(659.25, 0.12, 'triangle', 0.08, 0.08);
    this.playTone(783.99, 0.2, 'sine', 0.08, 0.16);
  }

  auctionBid() {
    this.playTone(440, 0.08, 'triangle', 0.08, 0);
    this.playTone(660, 0.1, 'sine', 0.06, 0.06);
  }

  gavel() {
    this.playTone(160, 0.14, 'square', 0.06, 0);
    this.playTone(120, 0.18, 'square', 0.05, 0.16);
  }

  alert() {
    this.playTone(330, 0.14, 'sawtooth', 0.04, 0);
    this.playTone(260, 0.2, 'sawtooth', 0.04, 0.14);
  }

  victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => this.playTone(n, 0.26, 'triangle', 0.09, i * 0.11));
  }
}

export const sounds = new SoundEngine();
