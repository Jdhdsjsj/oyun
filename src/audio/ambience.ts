/**
 * Ortam sesi: Web Audio ile üretilen sade bir uğultu. Ses dosyası kullanılmaz.
 * Çalışan sunucu ve soğutucu sayısına göre yükselir, güç kesilince susar, jeneratör çalışırken alçak bir gürültü eklenir.
 */
export interface AmbienceInput {
  running: number;
  coolers: number;
  powerFactor: number;
  generator: boolean;
  paused: boolean;
}

export class Ambience {
  private ctx: AudioContext | null = null;
  private hum: GainNode | null = null;
  private air: GainNode | null = null;
  private gen: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  /** Test ve hata ayıklama için: son hedef seviyeler. */
  levels = { hum: 0, air: 0, gen: 0 };

  get active(): boolean {
    return this.ctx !== null;
  }

  /** Kullanıcı etkileşiminden sonra çağrılmalı (tarayıcılar sesi ancak o zaman başlatır). */
  start(): boolean {
    if (this.ctx) return true;
    const Ctor = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctor) return false;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      // Çıkışın gerçekten ses taşıdığını ölçebilmek için (test ve tanılama).
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      master.connect(this.analyser);
      const tone = (freq: number, type: OscillatorType, gain: GainNode): void => {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.connect(gain);
        osc.start();
      };
      const make = (): GainNode => {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.connect(master);
        return g;
      };
      this.hum = make();
      tone(98, 'sine', this.hum);
      tone(147, 'sine', this.hum);
      // Hava akışı: süzülmüş gürültü
      this.air = make();
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        last = last * 0.97 + (Math.random() * 2 - 1) * 0.03;
        data[i] = last * 6;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      noise.connect(filter);
      filter.connect(this.air);
      noise.start();
      this.gen = make();
      tone(46, 'sawtooth', this.gen);
      tone(69, 'triangle', this.gen);
      this.ctx = ctx;
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  update(input: AmbienceInput): void {
    const on = input.paused ? 0.5 : 1;
    const powered = Math.max(0, Math.min(1, input.powerFactor));
    this.levels = {
      hum: Math.min(0.16, 0.02 * Math.sqrt(input.running)) * powered * on,
      air: Math.min(0.22, 0.03 + 0.05 * Math.sqrt(input.coolers)) * powered * on,
      gen: input.generator ? 0.09 * on : 0,
    };
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.hum?.gain.setTargetAtTime(this.levels.hum, t, 0.6);
    this.air?.gain.setTargetAtTime(this.levels.air, t, 0.6);
    this.gen?.gain.setTargetAtTime(this.levels.gen, t, 0.9);
  }

  /** Hoparlöre giden sinyalin o anki düzeyi: 0 = sessiz, 1 = tam ölçek. */
  measure(): { rms: number; peak: number; state: string } {
    const a = this.analyser;
    if (!a || !this.ctx) return { rms: 0, peak: 0, state: 'kapalı' };
    const data = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(data);
    let sum = 0;
    let peak = 0;
    for (const v of data) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
    return { rms: Math.sqrt(sum / data.length), peak, state: this.ctx.state };
  }

  stop(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.hum = this.air = this.gen = null;
    this.analyser = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
