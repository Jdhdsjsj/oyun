import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cueForAction, cuesForEvents, cuesForInbox, sirenFor, SOUND_CUES } from '../src/audio/cues';
import type { ActiveHazard, GameEvent, InboxMessage } from '../src/sim/types';

const msg = (id: number, kind: InboxMessage['kind']): InboxMessage =>
  ({ id, minute: 0, kind, from: 'Deneme A.Ş.', person: 'Ayşe', subject: 'Konu', body: 'Metin' }) as InboxMessage;
const hazard = (kind: ActiveHazard['kind'], mitigated = false): ActiveHazard =>
  ({ kind, roomId: 'sunucu', objectId: null, startMinute: 0, endMinute: 60, mitigated }) as ActiveHazard;

test('ses işaretleri: kesinti alarmı, elektrik gelince onay, başarı ve iflas', () => {
  const ev = (list: GameEvent[]): string[] => cuesForEvents(list);
  assert.deepEqual(ev([{ kind: 'outage', phase: 'start' }]), ['alarm']);
  assert.deepEqual(ev([{ kind: 'outage', phase: 'generator' }]), [], 'jeneratörün sesi ortam sesinde zaten var');
  assert.deepEqual(ev([{ kind: 'outage', phase: 'end' }]), ['restore']);
  assert.deepEqual(ev([{ kind: 'achievement', id: 'ilk_musteri', title: 'İlk müşteri' }]), ['success']);
  assert.deepEqual(ev([{ kind: 'stage', index: 0, title: 'İlk adım', final: false }]), ['success']);
  assert.deepEqual(ev([{ kind: 'bankrupt' }]), ['danger']);
  assert.deepEqual(ev([{ kind: 'notice', severity: 'danger', text: 'Sunucu arızalandı.' }]), ['danger']);
  assert.deepEqual(ev([{ kind: 'notice', severity: 'info', text: 'Bilgi.' }]), [], 'sıradan bildirimler sessizdir');
  assert.deepEqual(ev([]), []);
});

test('aynı anda gelen aynı işaretler bir kez çalar', () => {
  const cues = cuesForEvents([
    { kind: 'stage', index: 0, title: 'a', final: false }, { kind: 'stage', index: 1, title: 'b', final: false },
    { kind: 'achievement', id: 'x', title: 'x' }, { kind: 'won' },
    { kind: 'notice', severity: 'danger', text: '1' }, { kind: 'notice', severity: 'danger', text: '2' },
  ]);
  assert.deepEqual(cues, ['success', 'danger']);
  for (const cue of cues) assert.ok((SOUND_CUES as readonly string[]).includes(cue));
});

test('müşteri mesajı: yeni şikâyet ve ceza bildirim sesi çıkarır, eski mesajlar çıkarmaz', () => {
  const old = [msg(1, 'sikayet'), msg(2, 'bilgi')];
  assert.deepEqual(cuesForInbox(2, old), [], 'daha önce görülen mesajlar');
  assert.deepEqual(cuesForInbox(2, [...old, msg(3, 'sikayet')]), ['message']);
  assert.deepEqual(cuesForInbox(2, [...old, msg(3, 'ceza'), msg(4, 'sikayet')]), ['message'], 'birden çok mesaj tek ses');
  assert.deepEqual(cuesForInbox(2, [...old, msg(3, 'bilgi'), msg(4, 'tesekkur')]), ['chime'], 'iyi haber daha yumuşak bir ses');
  assert.deepEqual(cuesForInbox(0, []), []);
});

test('siren: yalnızca süren ve bastırılmamış yangında çalar', () => {
  assert.equal(sirenFor(hazard('yangin')), true);
  assert.equal(sirenFor(hazard('yangin', true)), false, 'söndürme sistemi devredeyse siren susar');
  assert.equal(sirenFor(hazard('su')), false);
  assert.equal(sirenFor(hazard('ddos')), false);
  assert.equal(sirenFor(null), false);
});

test('yeni işaretler: sıra değişimi, senaryo sonucu, gün sonu ve uyarı', () => {
  const ev = (list: GameEvent[]): string[] => cuesForEvents(list);
  assert.deepEqual(ev([{ kind: 'rank', rank: 3, previous: 4 }]), ['rank_up'], 'sıra yükselince');
  assert.deepEqual(ev([{ kind: 'rank', rank: 5, previous: 4 }]), ['rank_down']);
  assert.deepEqual(ev([{ kind: 'scenario', id: 'hizli', title: 'Hızlı büyüme', result: 'kazanildi', day: 30 }]), ['success']);
  assert.deepEqual(ev([{ kind: 'scenario', id: 'hizli', title: 'Hızlı büyüme', result: 'kaybedildi', day: 46 }]), ['danger']);
  assert.deepEqual(ev([{ kind: 'notice', severity: 'warn', text: 'Raf ısınıyor.' }]), ['warn']);
  assert.deepEqual(ev([{ kind: 'notice', severity: 'success', text: 'İyi haber.' }]), [], 'sıradan iyi haber sessizdir');
  const report = { day: 1 } as Extract<GameEvent, { kind: 'dayEnd' }>['report'];
  assert.deepEqual(ev([{ kind: 'dayEnd', report }]), ['day']);
  // Tehlike uyarıyı bastırır: aynı adımda ikisi de geldiyse yalnızca tehlike sesi çalar.
  assert.deepEqual(ev([{ kind: 'notice', severity: 'warn', text: 'a' }, { kind: 'notice', severity: 'danger', text: 'b' }]), ['danger']);
  assert.deepEqual(ev([{ kind: 'notice', severity: 'danger', text: 'b' }, { kind: 'notice', severity: 'warn', text: 'a' }]), ['danger']);
});

test('eylem sesleri: başarılı eylem kendi sesini, başarısız eylem hata sesini çıkarır', () => {
  for (const cue of ['place', 'remove', 'buy', 'sign', 'research', 'floor', 'click', 'error', 'warn', 'day', 'rank_up', 'rank_down']) {
    assert.ok((SOUND_CUES as readonly string[]).includes(cue), cue);
  }
  assert.equal(new Set(SOUND_CUES).size, SOUND_CUES.length);
  assert.equal(cueForAction(true, 'place'), 'place');
  assert.equal(cueForAction(true), 'click', 'özel sesi olmayan eylem tık sesi çıkarır');
  assert.equal(cueForAction(false, 'place'), 'error');
  assert.equal(cueForAction(false), 'error');
  assert.equal(cueForAction(true, null), null, 'sessiz eylem');
  assert.equal(cueForAction(false, null), 'error', 'sessiz eylem de başarısız olursa haber verir');
});
