import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barSeconds, midiToFreq, MOOD_SCALES, moodFor, MOODS, pitchClass, planBar, type Mood, type MusicNote } from '../src/audio/music';

const VOICES = ['pad', 'bass', 'pluck', 'bell'];
const bars = (mood: Mood, seed = 7, count = 16): MusicNote[][] => Array.from({ length: count }, (_, bar) => planBar(bar, mood, seed));
const of = (notes: MusicNote[], voice: string): MusicNote[] => notes.filter((n) => n.voice === voice);
const mean = (list: MusicNote[][]): number => list.reduce((sum, b) => sum + b.length, 0) / list.length;

test('nota yardımcıları: la 440 Hz, perde sınıfı oktavdan bağımsız', () => {
  assert.equal(midiToFreq(69), 440);
  assert.ok(Math.abs(midiToFreq(57) - 220) < 1e-9);
  assert.equal(pitchClass(440), 9);
  assert.equal(pitchClass(220), 9);
  assert.equal(pitchClass(midiToFreq(62)), 2, 're');
  assert.equal(pitchClass(midiToFreq(37)), 1);
});

test('tempo: gergin müzik en hızlı, gece müziği en yavaş; ölçü iki ile beş saniye arası', () => {
  assert.deepEqual([...MOODS], ['sakin', 'yogun', 'gergin', 'gece']);
  for (const mood of MOODS) assert.ok(barSeconds(mood) >= 2 && barSeconds(mood) <= 5, `${mood}: ${barSeconds(mood)} sn`);
  assert.ok(barSeconds('gergin') < barSeconds('yogun') && barSeconds('yogun') < barSeconds('sakin') && barSeconds('sakin') < barSeconds('gece'));
});

test('ölçü planı tekrarlanabilir: aynı ölçü, ruh hâli ve tohum aynı notaları verir', () => {
  for (const mood of MOODS) {
    assert.deepEqual(planBar(5, mood, 11), planBar(5, mood, 11));
    assert.deepEqual(planBar(0, mood, 11), planBar(0, mood, 11));
  }
  // Tohum ezgiyi değiştirir (yoğun müzikte arpej farklılaşır), akorları değiştirmez.
  const a = bars('yogun', 1);
  const b = bars('yogun', 2);
  assert.notDeepEqual(a.map((n) => of(n, 'pluck')), b.map((n) => of(n, 'pluck')));
  assert.deepEqual(a.map((n) => of(n, 'pad')), b.map((n) => of(n, 'pad')));
  assert.deepEqual(planBar(-3, 'sakin', 1), planBar(0, 'sakin', 1), 'geçersiz ölçü numarası ilk ölçüdür');
});

test('her nota geçerlidir: ölçünün içinde başlar, duyulur aralıkta ve ölçülü seviyededir', () => {
  for (const mood of MOODS) {
    const length = barSeconds(mood);
    for (const [bar, notes] of bars(mood, 3, 24).entries()) {
      assert.ok(notes.length >= 4 && notes.length <= 32, `${mood} ölçü ${bar}: ${notes.length} nota`);
      for (const n of notes) {
        const label = `${mood} ölçü ${bar} ${n.voice}`;
        assert.ok(VOICES.includes(n.voice), label);
        assert.ok(n.time >= 0 && n.time < length, `${label}: başlangıç ${n.time}`);
        assert.ok(n.dur > 0.05 && n.time + n.dur <= length * 1.6, `${label}: süre ${n.dur}`);
        assert.ok(n.freq >= 30 && n.freq <= 2200, `${label}: ${n.freq} Hz`);
        assert.ok(n.gain > 0 && n.gain <= 0.3, `${label}: seviye ${n.gain}`);
      }
      assert.ok(of(notes, 'pad').length >= 3, `${mood} ölçü ${bar}: akor en az üç sesli`);
      assert.ok(of(notes, 'bass').length >= 1, `${mood} ölçü ${bar}: bas var`);
    }
  }
});

test('notalar ruh hâlinin gamında kalır: sakin, yoğun ve gece doğal minör; gergin müzik armonik minör', () => {
  assert.deepEqual([...MOOD_SCALES.sakin].sort((a, b) => a - b), [0, 2, 4, 5, 7, 9, 10], 're minör');
  assert.deepEqual(MOOD_SCALES.yogun, MOOD_SCALES.sakin);
  assert.ok(MOOD_SCALES.gergin.includes(1), 'gergin müzikte yeden ses (do diyez) vardır');
  for (const mood of MOODS) {
    for (const seed of [1, 2, 3]) {
      for (const notes of bars(mood, seed, 16)) {
        for (const n of notes) assert.ok(MOOD_SCALES[mood].includes(pitchClass(n.freq)), `${mood}: ${n.voice} ${n.freq.toFixed(1)} Hz gam dışı (${pitchClass(n.freq)})`);
      }
    }
  }
  assert.ok(bars('gergin').some((notes) => notes.some((n) => pitchClass(n.freq) === 1)), 'gergin müzik yeden sesi gerçekten kullanır');
});

test('akor yürüyüşü dört ölçüde bir döner ve içinde en az üç farklı akor vardır', () => {
  for (const mood of MOODS) {
    const list = bars(mood, 5, 8);
    const root = (notes: MusicNote[]): number => Math.min(...of(notes, 'bass').map((n) => n.freq));
    const chord = (notes: MusicNote[]): string => of(notes, 'pad').map((n) => n.freq.toFixed(2)).sort().join(',');
    for (let bar = 0; bar < 4; bar++) {
      assert.equal(root(list[bar]!), root(list[bar + 4]!), `${mood}: ölçü ${bar} ile ${bar + 4} aynı kökte`);
      assert.equal(chord(list[bar]!), chord(list[bar + 4]!));
    }
    assert.ok(new Set(list.slice(0, 4).map(chord)).size >= 3, `${mood}: akorlar değişir`);
  }
});

test('ruh hâlleri duyulur biçimde ayrışır: yoğun müzik dolu, gece müziği seyrek, gergin müzik vuruşlu ve çansız', () => {
  assert.ok(mean(bars('yogun')) > mean(bars('sakin')), `yoğun ${mean(bars('yogun'))} > sakin ${mean(bars('sakin'))}`);
  assert.ok(mean(bars('sakin')) > mean(bars('gece')), `sakin ${mean(bars('sakin'))} > gece ${mean(bars('gece'))}`);
  for (const notes of bars('gergin')) {
    assert.equal(of(notes, 'bass').length, 4, 'gergin: her vuruşta bas');
    assert.equal(of(notes, 'bell').length, 0, 'gergin: çan yok');
  }
  for (const notes of bars('gece')) assert.ok(of(notes, 'pluck').length <= 3, 'gece: seyrek ezgi');
  assert.ok(bars('sakin').some((notes) => of(notes, 'bell').length > 0), 'sakin müzikte ara sıra çan duyulur');
  assert.ok(bars('yogun').every((notes) => of(notes, 'pluck').length >= 4), 'yoğun müzikte arpej sürer');
});

test('ruh hâli seçimi: tehlike gergin, gece yarısı gece, yoğun iş yoğun, yoksa sakin', () => {
  const base = { outage: false, hazard: false, alerts: 0, hour: 14, load: 0.3, contracts: 2 };
  assert.equal(moodFor(base), 'sakin');
  assert.equal(moodFor({ ...base, outage: true }), 'gergin');
  assert.equal(moodFor({ ...base, hazard: true }), 'gergin');
  assert.equal(moodFor({ ...base, alerts: 3 }), 'gergin');
  assert.equal(moodFor({ ...base, alerts: 2 }), 'sakin');
  assert.equal(moodFor({ ...base, hour: 23 }), 'gece');
  assert.equal(moodFor({ ...base, hour: 3 }), 'gece');
  assert.equal(moodFor({ ...base, hour: 6 }), 'sakin');
  assert.equal(moodFor({ ...base, load: 0.8 }), 'yogun');
  assert.equal(moodFor({ ...base, contracts: 6 }), 'yogun');
  assert.equal(moodFor({ ...base, hour: 2, outage: true }), 'gergin', 'tehlike her şeyin önündedir');
  assert.equal(moodFor({ ...base, hour: 2, load: 0.9 }), 'gece', 'gece, yoğunluğun önündedir');
});

test('denge: ezgi ve çan akorun önünde duyulur, bas baskın değildir', () => {
  for (const mood of MOODS) {
    for (const notes of bars(mood, 4, 8)) {
      const pad = Math.max(...of(notes, 'pad').map((n) => n.gain));
      const bass = Math.max(...of(notes, 'bass').map((n) => n.gain));
      const pluck = of(notes, 'pluck').map((n) => n.gain);
      assert.ok(bass <= 0.14, `${mood}: bas ${bass}`);
      if (pluck.length > 0) assert.ok(Math.max(...pluck) >= pad * 1.8, `${mood}: ezgi ${Math.max(...pluck)} / akor ${pad}`);
      for (const bell of of(notes, 'bell')) assert.ok(bell.gain >= pad * 1.4, `${mood}: çan ${bell.gain}`);
    }
  }
});
