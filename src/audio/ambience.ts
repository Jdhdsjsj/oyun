/**
 * Oyunun sesleri: Web Audio ile üretilir, ses dosyası kullanılmaz.
 * Ortam uğultusu çalışan sunucu ve soğutucu sayısına göre yükselir, güç kesilince susar, jeneratör çalışırken alçak bir gürültü eklenir.
 * Üstüne kısa işaret sesleri (alarm, bildirim, başarı) ve yangın sireni biner.
 */
import type { SoundCue } from './cues';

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
  private fx: GainNode | null = null;
  private siren: { osc: OscillatorNode; lfo: OscillatorNode; gain: GainNode } | null = null;
  private sirenWanted = false;
  /** Test ve hata ayıklama için: son hedef seviyeler. */
  levels = { hum: 0, air: 0, gen: 0 };
  /** Test ve hata ayıklama için: çalınan işaret seslerinin sayısı. */
  played: Partial<Record<SoundCue, number>> = {};

  /** Siren şu an çalıyor mu? */
  get sirenOn(): boolean {
    return this.siren !== null;
  }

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
      // İşaret sesleri ve siren için ayrı bir yol.
      this.fx = ctx.createGain();
      this.fx.gain.value = 0.9;
      this.fx.connect(master);
      this.ctx = ctx;
      this.applySiren();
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

  /** Kısa bir işaret sesi çalar. Ses kapalıysa hiçbir şey yapmaz. */
  play(cue: SoundCue): void {
    const ctx = this.ctx;
    const out = this.fx;
    if (!ctx || !out) return;
    this.played[cue] = (this.played[cue] ?? 0) + 1;
    const t0 = ctx.currentTime + 0.02;
    const note = (freq: number, start: number, length: number, type: OscillatorType = 'sine', volume = 0.22): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.linearRampToValueAtTime(volume, t0 + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + length);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t0 + start);
      osc.stop(t0 + start + length + 0.05);
    };
    switch (cue) {
      case 'alarm': for (let i = 0; i < 3; i++) note(440, i * 0.32, 0.22, 'square', 0.13); break;
      case 'restore': note(523.25, 0, 0.18); note(783.99, 0.14, 0.32); break;
      case 'success': note(523.25, 0, 0.16, 'triangle'); note(659.25, 0.12, 0.16, 'triangle'); note(783.99, 0.24, 0.42, 'triangle'); break;
      case 'danger': note(196, 0, 0.3, 'sawtooth', 0.12); note(146.83, 0.22, 0.45, 'sawtooth', 0.12); break;
      case 'message': note(880, 0, 0.12); note(660, 0.13, 0.24); break;
      case 'chime': note(987.77, 0, 0.26, 'sine', 0.13); break;
    }
  }

  /** Yangın sirenini açar ya da kapatır. Ses sonradan açılırsa istenen durum o zaman uygulanır. */
  setSiren(on: boolean): void {
    this.sirenWanted = on;
    this.applySiren();
  }

  private applySiren(): void {
    const ctx = this.ctx;
    const out = this.fx;
    if (!ctx || !out) return;
    if (this.sirenWanted && !this.siren) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 760;
      // Yavaş bir salınım perdeyi iniltip çıkarır.
      const lfo = ctx.createOscillator();
      lfo.type = 'triangle';
      lfo.frequency.value = 0.9;
      const depth = ctx.createGain();
      depth.gain.value = 220;
      lfo.connect(depth);
      depth.connect(osc.frequency);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(0.06, ctx.currentTime, 0.2);
      osc.connect(gain);
      gain.connect(out);
      osc.start();
      lfo.start();
      this.siren = { osc, lfo, gain };
    } else if (!this.sirenWanted && this.siren) {
      const s = this.siren;
      this.siren = null;
      s.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      s.osc.stop(ctx.currentTime + 0.7);
      s.lfo.stop(ctx.currentTime + 0.7);
    }
  }

  stop(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.fx = null;
    this.siren = null;
    this.hum = this.air = this.gen = null;
    this.analyser = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
