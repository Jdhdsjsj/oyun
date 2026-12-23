/**
 * Oyunun sesleri: Web Audio ile üretilir, ses dosyası kullanılmaz.
 * Ortam uğultusu çalışan sunucu ve soğutucu sayısına göre yükselir, güç kesilince susar, jeneratör çalışırken alçak bir gürültü eklenir.
 * Üstüne kısa işaret sesleri (alarm, bildirim, başarı) ve yangın sireni biner.
 */
import type { SoundCue } from './cues';
import { barSeconds, moodFor, planBar, type Mood, type MoodInput, type MusicNote } from './music';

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
  /** Ortam sesleri ve işaret seslerinin ortak düzeyi; müziğin düzeyi ayrıdır. */
  private soundBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicIn: GainNode | null = null;
  private padIn: BiquadFilterNode | null = null;
  private echoIn: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private volumes = { sound: 0.8, music: 0.5 };
  private mood: Mood = 'sakin';
  private musicSeed = 1;
  private musicPaused = false;
  private nextBarAt = 0;
  private bar = 0;
  private lastCueAt: Partial<Record<SoundCue, number>> = {};
  private siren: { osc: OscillatorNode; lfo: OscillatorNode; gain: GainNode } | null = null;
  private sirenWanted = false;
  /** Test ve hata ayıklama için: müziğin durumu. */
  music: { bars: number; notes: number; mood: Mood | null } = { bars: 0, notes: 0, mood: null };
  /** Test ve hata ayıklama için: son hedef seviyeler. */
  levels = { hum: 0, air: 0, gen: 0 };
  /** Test ve hata ayıklama için: çalınan işaret seslerinin sayısı. */
  played: Partial<Record<SoundCue, number>> = {};

  /** Test ve tanılama için: ses ve müzik yollarının ayarlı düzeyleri (0 = kapalı). */
  get mix(): { sound: number; music: number } {
    return { ...this.volumes };
  }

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
      master.gain.value = 0.7;
      master.connect(ctx.destination);
      const soundBus = ctx.createGain();
      soundBus.gain.value = this.volumes.sound;
      soundBus.connect(master);
      this.soundBus = soundBus;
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
        g.connect(soundBus);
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
      this.fx.connect(soundBus);
      // Kısa gürültü: yerleştirme ve kaldırma seslerinin "tok" kısmı.
      const burst = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
      const burstData = burst.getChannelData(0);
      for (let i = 0; i < burstData.length; i++) burstData[i] = Math.random() * 2 - 1;
      this.noise = burst;
      // Müzik yolu: akorlar yumuşak bir süzgeçten, ezgi ve çan kısa bir yankıdan geçer.
      const musicBus = ctx.createGain();
      musicBus.gain.value = this.volumes.music;
      musicBus.connect(master);
      const musicIn = ctx.createGain();
      musicIn.gain.value = 1;
      musicIn.connect(musicBus);
      const padIn = ctx.createBiquadFilter();
      padIn.type = 'lowpass';
      padIn.frequency.value = 1700;
      padIn.Q.value = 0.4;
      padIn.connect(musicIn);
      const echoIn = ctx.createGain();
      echoIn.gain.value = 0.45;
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.38;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.3;
      echoIn.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(musicIn);
      this.musicBus = musicBus;
      this.musicIn = musicIn;
      this.padIn = padIn;
      this.echoIn = echoIn;
      this.ctx = ctx;
      this.nextBarAt = 0;
      this.timer = setInterval(() => this.scheduleMusic(), 200);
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

  /** Ses ve müzik düzeyleri (0–1); 0 o yolu tamamen susturur. */
  setVolumes(sound: number, music: number): void {
    const clamp = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
    const wasSilent = this.volumes.music <= 0;
    this.volumes = { sound: clamp(sound), music: clamp(music) };
    const ctx = this.ctx;
    if (!ctx) return;
    this.soundBus?.gain.setTargetAtTime(this.volumes.sound, ctx.currentTime, 0.08);
    this.musicBus?.gain.setTargetAtTime(this.volumes.music, ctx.currentTime, 0.25);
    // Müzik yeniden açıldığında hemen yeni bir ölçüyle başlar.
    if (wasSilent && this.volumes.music > 0) this.nextBarAt = 0;
  }

  /** Müziğin ruh hâlini oyunun durumuna göre seçer. `seed` ezgiyi oyundan oyuna değiştirir; duraklatılınca müzik yavaşça kısılır. */
  setMusic(input: MoodInput & { seed: number; paused: boolean }): void {
    this.mood = moodFor(input);
    this.musicSeed = input.seed >>> 0;
    this.musicPaused = input.paused;
    const ctx = this.ctx;
    if (ctx) this.musicIn?.gain.setTargetAtTime(input.paused ? 0.55 : 1, ctx.currentTime, 0.4);
  }

  /** Sıradaki ölçüleri önceden planlar ve notalarını ses saatine yerleştirir. */
  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicIn || this.volumes.music <= 0 || ctx.state !== 'running') return;
    if (this.nextBarAt < ctx.currentTime) this.nextBarAt = ctx.currentTime + 0.08;
    while (this.nextBarAt < ctx.currentTime + 0.7) {
      const mood = this.mood;
      const notes = planBar(this.bar, mood, this.musicSeed);
      for (const note of notes) this.playNote(ctx, note, this.nextBarAt);
      this.music = { bars: this.music.bars + 1, notes: this.music.notes + notes.length, mood };
      this.nextBarAt += barSeconds(mood);
      this.bar += 1;
    }
  }

  private playNote(ctx: AudioContext, note: MusicNote, barStart: number): void {
    const t = barStart + note.time;
    const end = t + note.dur;
    const gain = ctx.createGain();
    const env = gain.gain;
    const osc = (type: OscillatorType, freq: number, detune = 0, stopAt = end + 0.1): OscillatorNode => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = detune;
      o.connect(gain);
      o.start(t);
      o.stop(stopAt);
      return o;
    };
    env.setValueAtTime(0.0001, t);
    if (note.voice === 'pad') {
      // İki hafif akortsuz testere dalga: geniş, yumuşak bir akor sesi.
      const attack = Math.min(0.9, note.dur * 0.3);
      const release = Math.min(1.2, note.dur * 0.35);
      env.linearRampToValueAtTime(note.gain, t + attack);
      env.setValueAtTime(note.gain, end - release);
      env.linearRampToValueAtTime(0.0001, end);
      osc('sawtooth', note.freq, -7);
      osc('sawtooth', note.freq, 7);
      if (this.padIn) gain.connect(this.padIn);
    } else if (note.voice === 'bass') {
      env.linearRampToValueAtTime(note.gain, t + 0.02);
      env.exponentialRampToValueAtTime(Math.max(0.0002, note.gain * 0.45), t + note.dur * 0.7);
      env.linearRampToValueAtTime(0.0001, end);
      // Temel ses ve bir oktav üstü: küçük hoparlörlerde de duyulur, derin uğultu yapmaz.
      osc('triangle', note.freq);
      osc('sine', note.freq * 2);
      if (this.musicIn) gain.connect(this.musicIn);
    } else if (note.voice === 'pluck') {
      env.linearRampToValueAtTime(note.gain, t + 0.006);
      env.exponentialRampToValueAtTime(0.0002, end);
      osc('triangle', note.freq);
      if (this.musicIn) gain.connect(this.musicIn);
      if (this.echoIn) gain.connect(this.echoIn);
    } else {
      // Çan: temel ses ve uyumsuz bir üst ses.
      env.linearRampToValueAtTime(note.gain, t + 0.004);
      env.exponentialRampToValueAtTime(0.0002, end);
      osc('sine', note.freq);
      const partial = ctx.createGain();
      partial.gain.value = 0.3;
      const high = ctx.createOscillator();
      high.type = 'sine';
      high.frequency.value = note.freq * 2.76;
      high.connect(partial);
      partial.connect(gain);
      high.start(t);
      high.stop(end + 0.1);
      if (this.musicIn) gain.connect(this.musicIn);
      if (this.echoIn) gain.connect(this.echoIn);
    }
  }

  /** Kısa bir işaret sesi çalar. Ses kapalıysa hiçbir şey yapmaz; aynı ses çok sık yinelenmez. */
  play(cue: SoundCue): void {
    const ctx = this.ctx;
    const out = this.fx;
    if (!ctx || !out || this.volumes.sound <= 0) return;
    const now = ctx.currentTime;
    if (now - (this.lastCueAt[cue] ?? -1) < 0.06) return;
    this.lastCueAt[cue] = now;
    this.played[cue] = (this.played[cue] ?? 0) + 1;
    const t0 = now + 0.02;
    const note = (freq: number, start: number, length: number, type: OscillatorType = 'sine', volume = 0.22, slideTo?: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0 + start);
      if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + start + length);
      gain.gain.setValueAtTime(0.0001, t0 + start);
      gain.gain.linearRampToValueAtTime(volume, t0 + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + length);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t0 + start);
      osc.stop(t0 + start + length + 0.05);
    };
    /** Süzülmüş kısa gürültü: tok vuruş ya da hışırtı. */
    const thud = (start: number, length: number, cutoff: number, volume: number): void => {
      if (!this.noise) return;
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, t0 + start);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + length);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      src.start(t0 + start);
      src.stop(t0 + start + length + 0.02);
    };
    switch (cue) {
      case 'alarm': for (let i = 0; i < 3; i++) note(440, i * 0.32, 0.22, 'square', 0.13); break;
      case 'restore': note(523.25, 0, 0.18); note(783.99, 0.14, 0.32); break;
      case 'success': note(523.25, 0, 0.16, 'triangle'); note(659.25, 0.12, 0.16, 'triangle'); note(783.99, 0.24, 0.42, 'triangle'); break;
      case 'danger': note(196, 0, 0.3, 'sawtooth', 0.12); note(146.83, 0.22, 0.45, 'sawtooth', 0.12); break;
      case 'message': note(880, 0, 0.12); note(660, 0.13, 0.24); break;
      case 'chime': note(987.77, 0, 0.26, 'sine', 0.13); break;
      case 'warn': note(392, 0, 0.14, 'triangle', 0.12); note(349.23, 0.13, 0.22, 'triangle', 0.12); break;
      case 'day': note(587.33, 0, 0.5, 'sine', 0.09); note(880, 0.08, 0.6, 'sine', 0.07); note(1174.66, 0.16, 0.8, 'sine', 0.05); break;
      case 'rank_up': note(392, 0, 0.14, 'triangle', 0.16); note(523.25, 0.11, 0.14, 'triangle', 0.16); note(659.25, 0.22, 0.14, 'triangle', 0.16); note(1046.5, 0.33, 0.55, 'triangle', 0.18); break;
      case 'rank_down': note(523.25, 0, 0.16, 'triangle', 0.13); note(415.3, 0.14, 0.16, 'triangle', 0.13); note(311.13, 0.28, 0.4, 'triangle', 0.13); break;
      case 'place': thud(0, 0.12, 420, 0.5); note(150, 0, 0.14, 'sine', 0.25, 70); note(1300, 0.03, 0.05, 'square', 0.03); break;
      case 'remove': thud(0, 0.16, 900, 0.3); note(320, 0, 0.18, 'triangle', 0.14, 140); break;
      case 'buy': note(1318.5, 0, 0.09, 'square', 0.05); note(1760, 0.07, 0.22, 'square', 0.05); thud(0, 0.04, 3000, 0.12); break;
      case 'sign': note(659.25, 0, 0.12, 'triangle', 0.15); note(880, 0.1, 0.12, 'triangle', 0.15); note(1108.73, 0.2, 0.3, 'triangle', 0.15); break;
      case 'research': for (let i = 0; i < 5; i++) note(440 * 2 ** ((i * 3) / 12), i * 0.07, 0.16, 'sine', 0.1); break;
      case 'floor': note(1046.5, 0, 0.5, 'sine', 0.14); note(783.99, 0.18, 0.7, 'sine', 0.12); break;
      case 'click': note(900, 0, 0.035, 'triangle', 0.06); break;
      case 'error': note(140, 0, 0.16, 'square', 0.1); note(110, 0.12, 0.2, 'square', 0.1); break;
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
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.ctx = null;
    this.fx = null;
    this.siren = null;
    this.hum = this.air = this.gen = null;
    this.soundBus = this.musicBus = this.musicIn = this.echoIn = null;
    this.padIn = null;
    this.noise = null;
    this.analyser = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }
}
