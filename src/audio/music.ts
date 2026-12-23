/**
 * Arka plan müziğinin notaları. Müzik kayıttan çalınmaz; her ölçü burada, oyunun durumuna uyan bir ruh hâliyle üretilir.
 * Bu dosyada yalnızca karar vardır (hangi anda hangi nota); sesi üretmek `Ambience`in işidir. Saf işlevlerdir:
 * aynı ölçü, ruh hâli ve tohum hep aynı notaları verir.
 */
import { createRng } from '../sim/rng';

export const MOODS = ['sakin', 'yogun', 'gergin', 'gece'] as const;
export type Mood = (typeof MOODS)[number];
export type Voice = 'pad' | 'bass' | 'pluck' | 'bell';

export interface MusicNote {
  /** Ölçünün başından itibaren saniye. */
  time: number;
  /** Notanın süresi (saniye). */
  dur: number;
  freq: number;
  voice: Voice;
  /** Seviye (0–1). */
  gain: number;
}

const BEATS = 4;
const TEMPO: Record<Mood, number> = { sakin: 66, yogun: 84, gergin: 96, gece: 56 };

/** Bir ölçünün süresi (saniye). */
export function barSeconds(mood: Mood): number {
  return (60 / TEMPO[mood]) * BEATS;
}

export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Frekansın perde sınıfı: 0 = do, 2 = re, 9 = la. */
export function pitchClass(freq: number): number {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return ((midi % 12) + 12) % 12;
}

const MINOR = [0, 2, 4, 5, 7, 9, 10] as const;
/** Her ruh hâlinin kullanabildiği perde sınıfları: re minör; gergin müzikte yeden ses (do diyez) eklenir. */
export const MOOD_SCALES: Record<Mood, readonly number[]> = {
  sakin: MINOR,
  yogun: MINOR,
  gece: MINOR,
  gergin: [0, 1, 2, 4, 5, 7, 9, 10],
};

interface Chord {
  /** Bas notası (MIDI). */
  bass: number;
  /** Akorun sesleri (MIDI), kalından inceye. */
  pad: readonly number[];
}

/** Dört ölçülük akor yürüyüşleri. */
const PROGRESSIONS: Record<Mood, readonly Chord[]> = {
  // Dm9 – Bbmaj7 – Fmaj7 – C6/9
  sakin: [
    { bass: 38, pad: [53, 57, 60, 64] },
    { bass: 34, pad: [53, 57, 58, 62] },
    { bass: 41, pad: [52, 57, 60, 65] },
    { bass: 36, pad: [52, 55, 57, 62] },
  ],
  yogun: [
    { bass: 38, pad: [57, 60, 64, 65] },
    { bass: 34, pad: [58, 62, 65, 69] },
    { bass: 41, pad: [57, 60, 64, 69] },
    { bass: 36, pad: [55, 60, 62, 67] },
  ],
  // Dm(add9) – Gm7 – Bbmaj7 – Am7
  gece: [
    { bass: 38, pad: [50, 57, 64] },
    { bass: 43, pad: [53, 58, 62] },
    { bass: 34, pad: [50, 57, 58] },
    { bass: 33, pad: [52, 55, 60] },
  ],
  // Dm – Bb/D – Edim – A7
  gergin: [
    { bass: 38, pad: [50, 53, 57] },
    { bass: 38, pad: [50, 53, 58] },
    { bass: 40, pad: [52, 55, 58] },
    { bass: 33, pad: [49, 52, 55, 57] },
  ],
};

/** Çan sesleri: re minör pentatonik, üst oktavda. */
const BELLS = [74, 77, 79, 81, 84] as const;

/** Ölçü `bar` için notalar. `seed` ezgiyi (arpej ve çan) değiştirir; akorlar ve bas hep aynıdır. */
export function planBar(bar: number, mood: Mood, seed: number): MusicNote[] {
  const index = Number.isFinite(bar) && bar > 0 ? Math.floor(bar) : 0;
  const chords = PROGRESSIONS[mood];
  const chord = chords[index % chords.length] as Chord;
  const length = barSeconds(mood);
  const beat = length / BEATS;
  const rng = createRng(((seed >>> 0) ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);
  const notes: MusicNote[] = [];
  const push = (voice: Voice, midi: number, time: number, dur: number, gain: number): void => {
    notes.push({ voice, freq: midiToFreq(midi), time, dur, gain });
  };

  // Akor: ölçü boyunca uzar, bir sonraki ölçüyle hafifçe üst üste biner.
  const padGain = mood === 'gece' ? 0.042 : mood === 'gergin' ? 0.05 : 0.046;
  for (const midi of chord.pad) push('pad', midi, 0, length * 1.25, padGain);

  // Bas
  if (mood === 'gergin') {
    for (let b = 0; b < BEATS; b++) push('bass', chord.bass, b * beat, beat * 0.7, b === 0 ? 0.14 : 0.1);
  } else if (mood === 'yogun') {
    push('bass', chord.bass, 0, beat * 1.6, 0.13);
    push('bass', chord.bass + 12, beat * 2, beat * 1.2, 0.09);
  } else {
    push('bass', chord.bass, 0, beat * (mood === 'gece' ? 3.4 : 2.6), mood === 'gece' ? 0.1 : 0.12);
  }

  // Ezgi: akorun seslerinden kurulan arpej.
  const tones = [...chord.pad, (chord.pad[0] as number) + 12, (chord.pad[1] as number) + 12];
  if (mood === 'yogun') {
    // Sekizlik notalar; bazıları susar ama ölçü hiç boş kalmaz.
    let played = 0;
    for (let step = 0; step < 8; step++) {
      const rest = rng.next() < 0.22 && 8 - step > 4 - played;
      const midi = tones[(step + rng.int(0, 1) * 2) % tones.length] as number;
      if (rest) continue;
      push('pluck', midi + 12, step * (beat / 2), beat * 0.45, step % 2 === 0 ? 0.13 : 0.095);
      played++;
    }
  } else if (mood === 'gergin') {
    // Tek sesin ısrarlı vuruşu: gerilimi taşır.
    const midi = chord.bass + 24;
    for (let step = 0; step < 8; step++) {
      if (step % 4 === 3 && rng.next() < 0.5) continue;
      push('pluck', midi, step * (beat / 2), beat * 0.3, step % 4 === 0 ? 0.12 : 0.09);
    }
  } else {
    const count = mood === 'gece' ? rng.int(1, 2) : rng.int(3, 4);
    const slots = [0, 1, 2, 3, 1.5, 2.5];
    for (let i = 0; i < count; i++) {
      const slot = slots[(i + rng.int(0, 1)) % slots.length] as number;
      const midi = tones[rng.int(0, tones.length - 1)] as number;
      push('pluck', midi + 12, slot * beat, beat * (mood === 'gece' ? 1.6 : 0.9), mood === 'gece' ? 0.09 : 0.11);
    }
  }

  // Çan: seyrek, yüksek bir ses.
  const bellBar = mood === 'sakin' ? index % 2 === 1 : mood === 'gece' ? index % 4 === 2 : mood === 'yogun' ? index % 4 === 3 : false;
  if (bellBar) push('bell', BELLS[rng.int(0, BELLS.length - 1)] as number, beat * 2, Math.min(length * 0.9, beat * 3), 0.085);

  return notes;
}

export interface MoodInput {
  /** Şebeke kesintisi sürüyor mu? */
  outage: boolean;
  /** Yangın, su baskını ya da saldırı sürüyor mu? */
  hazard: boolean;
  /** Açık uyarı sayısı. */
  alerts: number;
  /** Oyun saati (0–23). */
  hour: number;
  /** Sunucuların ortalama yükü (0–1). */
  load: number;
  /** Aktif sözleşme sayısı. */
  contracts: number;
}

/** Oyunun durumuna uyan ruh hâli. Tehlike her şeyin önündedir; gece, yoğunluğun önündedir. */
export function moodFor(input: MoodInput): Mood {
  if (input.outage || input.hazard || input.alerts >= 3) return 'gergin';
  if (input.hour >= 22 || input.hour < 6) return 'gece';
  if (input.load >= 0.75 || input.contracts >= 6) return 'yogun';
  return 'sakin';
}
