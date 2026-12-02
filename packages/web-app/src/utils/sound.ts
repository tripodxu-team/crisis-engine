/**
 * Zero-dependency Web Audio synthesizer for crisp, tactile trading & crisis feedback.
 */
let audioCtx: AudioContext | null = null;
let muted = false;

export function setSoundMuted(next: boolean): void {
  muted = next;
}

export function isSoundMuted(): boolean {
  return muted;
}

function getCtx(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(freq: number, dur: number, type: OscillatorType, gainVal: number, delay = 0): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + delay);
    osc.stop(ctx.currentTime + delay + dur + 0.02);
  } catch {
    // Ignore audio context restrictions before user gesture
  }
}

export function playTradeFillSound(side: 'BUY' | 'SELL'): void {
  tone(side === 'BUY' ? 660 : 520, 0.08, 'triangle', 0.07, 0);
  tone(side === 'BUY' ? 880 : 415, 0.09, 'triangle', 0.05, 0.05);
}

export function playProfitSound(bigWin = false): void {
  tone(587.33, 0.1, 'sine', 0.08, 0);
  tone(880, 0.14, 'sine', 0.09, 0.08);
  if (bigWin) {
    tone(1174.66, 0.22, 'sine', 0.1, 0.16);
  }
}

export function playLossSound(): void {
  tone(310, 0.12, 'sawtooth', 0.05, 0);
  tone(220, 0.18, 'sawtooth', 0.05, 0.09);
}

export function playAlertSound(systemic = false): void {
  tone(systemic ? 440 : 520, 0.14, 'square', 0.045, 0);
  tone(systemic ? 349 : 440, 0.18, 'square', 0.045, 0.15);
}

export function playAchievementSound(): void {
  tone(523.25, 0.1, 'triangle', 0.07, 0);
  tone(659.25, 0.1, 'triangle', 0.07, 0.09);
  tone(783.99, 0.12, 'triangle', 0.08, 0.18);
  tone(1046.5, 0.24, 'triangle', 0.09, 0.27);
}
