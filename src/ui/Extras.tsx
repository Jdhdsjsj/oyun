/** Ekip ayrıntıları, güvenlik özeti, araştırma ağacı, müşteri mesajları ve felaket bandı. */
import type { ReactElement } from 'react';
import { CREW, CUSTOMER_RULES, DIFFICULTIES, HAZARDS, OBJECTS, PAY_LEVELS, ROOMS, SHIFT_IDS, STAFF, STAFF_ROLES, type StaffRole } from '../sim/config';
import { ACHIEVEMENTS, CAREER_STAGES, MAIN_GOAL_INDEX, requirementItems, stageBrief } from '../sim/progress';
import { findRival, RIVAL_RULES, standings } from '../sim/rivals';
import { findScenario, scenarioDaysLeft } from '../sim/scenarios';
import { crewMember, headCount, moraleLabel, onShift, staffWage } from '../sim/crew';
import { contactOf, openComplaints, reputationTier } from '../sim/customers';
import { dayOf, lockedRooms, type Snapshot } from '../sim/engine';
import { clock, duration, money, num, temp } from '../sim/format';
import { HAZARD_GUARD, HAZARD_KINDS, HAZARD_LABEL, roomHas } from '../sim/hazards';
import { RESEARCH, RESEARCH_BRANCHES, researchBlocker, researchDef, researchProgress, type ResearchBranch } from '../sim/research';
import type { GameState, HazardKind, InboxMessage } from '../sim/types';
import { Meter, Modal, type Tone } from './common';
import { IconCheck, IconDrop, IconFlame, IconFlask, IconShield, IconStar, IconWarn } from './icons';
import type { UiActions } from './types';

interface Props { state: GameState; snap: Snapshot; actions: UiActions }

// ------------------------------------------------------------------ ekip

function moraleTone(morale: number): Tone {
  return morale >= 50 ? 'good' : morale >= 25 ? 'warn' : 'danger';
}

/** Tesis yönetimi penceresindeki ekip listesi: işe alım, moral, maaş düzeyi, vardiya ve prim. */
export function CrewList({ state, snap, actions }: Props): ReactElement {
  const desks = state.objects.filter((o) => o.type === 'desk').length;
  const opsTone: Tone = snap.opsTemp >= CREW.hotTemp ? 'danger' : snap.opsTemp > CREW.comfortTemp ? 'warn' : 'good';
  const opsText = snap.opsTemp >= CREW.veryHotTemp ? 'bunaltıcı: çalışanlar yarı hızda' : snap.opsTemp >= CREW.hotTemp ? 'sıcak: çalışanlar yavaşladı, moral düşüyor'
    : snap.opsTemp > CREW.comfortTemp ? 'ılık: moral düşüyor' : 'rahat';
  const day = dayOf(state.minute);
  return (
    <>
      <p className="note">
        Çalışanlar isteğe bağlıdır: işe alırsan o işi senin yerine yapar ve her gün maaş alır. Her çalışana operasyon odasında bir Çalışma Masası gerekir
        (masa {desks}, ekip {state.staff.length}).{snap.dailyWages > 0 ? ` Toplam maaş: günde ${money(snap.dailyWages)}.` : ''} Aynı işe en çok {CREW.maxPerRole} kişi
        alabilirsin: iki kişi 1,5 kat, üç kişi 1,8 kat etki eder; maaş düzeyi ve vardiya ekip için ortaktır.
      </p>
      {state.staff.length > 0 && (
        <p className={`callout tone-${opsTone}`} data-ops-temp>
          {opsTone === 'good' ? <IconCheck /> : <IconWarn />}
          <span>Operasyon odası {temp(snap.opsTemp)} — {opsText}.{opsTone !== 'good' ? ' Odaya soğutucu koy.' : ''} Moral maaşa ve oda sıcaklığına bağlıdır; morali yüksek çalışan daha verimli, çok düşük çalışan istifa eder.</span>
        </p>
      )}
      <ul className="plans staff">
        {STAFF_ROLES.map((role: StaffRole) => {
          const def = STAFF[role];
          const hired = state.staff.includes(role);
          if (!hired) {
            return (
              <li key={role} className="plan" data-staff={role}>
                <div>
                  <strong>{def.name}</strong>
                  <span>{def.desc}</span>
                  <span>Maaş günde {money(def.wage)} · işe alım {money(def.hireFee)}</span>
                </div>
                <button type="button" className="btn btn-xs btn-primary" data-hire={role} onClick={() => actions.hireStaff(role)}>İşe al</button>
              </li>
            );
          }
          const member = crewMember(state, role);
          const team = headCount(state, role);
          const working = onShift(member, state.minute);
          const eff = snap.staffEff[role] ?? 0;
          const bonusWait = member.bonusDay > 0 ? member.bonusDay + CREW.bonusCooldownDays - day : 0;
          return (
            <li key={role} className="plan is-current crew" data-staff={role}>
              <div>
                <strong>{def.name} <span className="chip tone-neutral" data-team={role}>{team} kişi</span> <span className={`chip tone-${working ? (eff >= 1 ? 'good' : 'warn') : 'neutral'}`} data-eff={role}>{working ? `Verim %${Math.round(eff * 100)}` : 'Vardiya dışında'}</span></strong>
                <span>{def.desc}</span>
                <div className="crew-morale">
                  <span>Moral %{Math.round(member.morale)} · {moraleLabel(member.morale)}</span>
                  <Meter value={member.morale / 100} tone={moraleTone(member.morale)} label={`${def.name} morali`} text={`%${Math.round(member.morale)}`} />
                </div>
                <div className="hint-levels" role="radiogroup" aria-label={`${def.name} maaş düzeyi`}>
                  <span className="field-label">Maaş</span>
                  {PAY_LEVELS.map((level) => (
                    <button
                      key={level} type="button" role="radio" aria-checked={member.pay === level} className={`seg${member.pay === level ? ' is-on' : ''}`}
                      data-pay={`${role}:${level}`} title={`Moral zamanla %${CREW.pay[level].morale} civarına gelir.`}
                      onClick={() => { if (member.pay !== level) actions.setStaffPay(role, level); }}
                    >{CREW.pay[level].label}</button>
                  ))}
                  <span className="field-label">Vardiya</span>
                  {SHIFT_IDS.map((id) => (
                    <button
                      key={id} type="button" role="radio" aria-checked={member.shift === id} className={`seg${member.shift === id ? ' is-on' : ''}`}
                      data-shift={`${role}:${id}`} title={id === 'gunduz' ? 'Maaş %35 az; çalışan 20:00–08:00 arasında iş görmez.' : 'Günün her saatinde çalışır.'}
                      onClick={() => { if (member.shift !== id) actions.setStaffShift(role, id); }}
                    >{CREW.shift[id].label}</button>
                  ))}
                </div>
                <span>Maaş günde {money(staffWage(state, role) * team)}{team > 1 ? ` (${team} kişi × ${money(staffWage(state, role))})` : ''}</span>
              </div>
              <div className="crew-actions">
                <button
                  type="button" className="btn btn-xs" data-bonus={role} aria-disabled={bonusWait > 0}
                  title={bonusWait > 0 ? `${bonusWait} gün sonra yeniden verilebilir.` : `Moral hemen %${CREW.bonusMorale} puan yükselir.`}
                  onClick={() => actions.giveStaffBonus(role)}
                >Prim ver · {money(def.wage * CREW.bonusDays * team)}</button>
                <button
                  type="button" className="btn btn-xs" data-hire-more={role} aria-disabled={team >= CREW.maxPerRole}
                  title={team >= CREW.maxPerRole ? `Aynı işte en çok ${CREW.maxPerRole} kişi çalışabilir.` : 'Ekibe bir kişi daha katılır; boş bir masa gerekir.'}
                  onClick={() => actions.hireStaff(role)}
                >Bir kişi daha al · {money(def.hireFee)}</button>
                <button type="button" className="btn btn-xs" data-fire={role} onClick={() => actions.fireStaff(role)}>{team > 1 ? 'Bir kişiyi çıkar' : 'İşten çıkar'}</button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ güvenlik

const HAZARD_ICON: Record<HazardKind, ReactElement> = { yangin: <IconFlame />, su: <IconDrop />, ddos: <IconWarn />, hirsiz: <IconShield /> };

/** Tesis yönetimi penceresindeki güvenlik özeti: hangi felakete karşı hangi odada önlem var. */
export function SecuritySection({ state, snap, actions }: Props): ReactElement {
  const locked = lockedRooms(state);
  const rooms = ROOMS.filter((r) => !locked.includes(r.id));
  const used = rooms.filter((r) => state.objects.some((o) => o.x >= r.x0 && o.x <= r.x1 && o.z >= r.z0 && o.z <= r.z1));
  const live = state.objects.filter((o) => !snap.offlineIds.includes(o.id));
  const scrub = live.reduce((sum, o) => sum + (('scrubMbps' in OBJECTS[o.type] ? (OBJECTS[o.type] as { scrubMbps?: number }).scrubMbps : 0) ?? 0), 0);
  const guard = state.staff.includes('guvenlik');
  const guardNight = guard && crewMember(state, 'guvenlik').shift === 'tam';
  const coverage = (kind: 'suppression' | 'pump' | 'camera'): ReactElement => (
    <span className="chips">
      {used.length === 0 ? <span className="chip">Henüz cihaz yok</span> : used.map((r) => {
        const ok = roomHas(state.objects, r.id, kind);
        return <span key={r.id} className={`chip tone-${ok ? 'good' : 'warn'}`} data-cover={`${kind}:${r.id}:${ok ? 1 : 0}`}>{ok ? <IconCheck /> : <IconWarn />} {r.name}</span>;
      })}
    </span>
  );
  const status: Record<HazardKind, ReactElement> = {
    yangin: coverage('suppression'),
    su: coverage('pump'),
    ddos: (
      <span className="chips">
        <span className={`chip tone-${scrub > 0 ? (scrub >= snap.net.ispMbps * HAZARDS.ddos.maxScale ? 'good' : 'warn') : 'warn'}`}>
          {scrub > 0 ? <IconCheck /> : <IconWarn />} {scrub > 0 ? `${num(scrub)} Mbps süzülür` : 'Güvenlik duvarı yok'}
        </span>
        {snap.net.ispMbps > 0 && <span className="chip">En büyük saldırı ≈ {num(snap.net.ispMbps * HAZARDS.ddos.maxScale)} Mbps</span>}
      </span>
    ),
    hirsiz: (
      <span className="chips">
        {coverage('camera')}
        <span className={`chip tone-${guardNight ? 'good' : 'warn'}`}>{guardNight ? <IconCheck /> : <IconWarn />} {guard ? (guardNight ? 'Görevli gece de nöbette' : 'Görevli gece yok (gündüz vardiyası)') : 'Güvenlik görevlisi yok'}</span>
      </span>
    ),
  };
  return (
    <>
      <div className="hint-levels">
        <p className="note">
          Felaketler önceden bilinmez ama her birinin önlemi vardır. Önlemler soldaki <strong>Güvenlik</strong> bölümünden alınır.
          Bugüne kadar yaşanan felaket: {state.hazards.count}.
        </p>
        <button
          type="button" role="switch" aria-checked={state.settings.disasters} className={`seg${state.settings.disasters ? ' is-on' : ''}`} data-disasters
          onClick={() => actions.setSettings({ disasters: !state.settings.disasters })}
        >Felaketler: {state.settings.disasters ? 'Açık' : 'Kapalı'}</button>
      </div>
      <div className="table-wrap">
        <table className="table security">
          <thead><tr><th>Felaket</th><th>Önlem</th><th>Durum</th></tr></thead>
          <tbody>
            {HAZARD_KINDS.map((kind) => (
              <tr key={kind} data-hazard-row={kind}>
                <th scope="row"><span className="with-icon">{HAZARD_ICON[kind]} {HAZARD_LABEL[kind]}</span></th>
                <td>{HAZARD_GUARD[kind]}</td>
                <td>{status[kind]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Süren felaketi sahnenin üstünde gösteren bant. */
export function HazardBanner({ state, snap }: { state: GameState; snap: Snapshot }): ReactElement | null {
  const h = snap.hazard;
  if (!h) return null;
  const room = ROOMS.find((r) => r.id === h.roomId)?.name;
  const left = Math.max(0, h.endMinute - state.minute);
  const tone: Tone = h.mitigated ? 'warn' : 'danger';
  const detail = h.mitigated
    ? 'Önlem devrede; hasar yok.'
    : h.kind === 'yangin' ? 'Bu odada söndürme sistemi yok: yakındaki raflar zarar görüyor.'
      : h.kind === 'su' ? `${snap.offlineIds.length > 0 ? `${snap.offlineIds.length} cihaz devre dışı; ` : ''}rafların alt sunucuları su alıyor.`
        : `Hattan ${num(snap.ddosMbps)} Mbps saldırı trafiği geçiyor; ağ kapasitesi ${num(snap.net.capacityMbps)} Mbps'e düştü.`;
  return (
    <div className={`overlay overlay-tc hazard-banner tone-${tone}`} role="alert" data-hazard={h.kind}>
      {HAZARD_ICON[h.kind]}
      <span>
        <strong>{HAZARD_LABEL[h.kind]}{room ? ` · ${room}` : ''}</strong>
        <span>{detail} Kalan süre: {duration(left)}.</span>
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ araştırma

export function ResearchModal({ state, actions, onClose }: { state: GameState; actions: UiActions; onClose: () => void }): ReactElement {
  const active = state.research.active;
  const activeDef = researchDef(active?.id);
  const progress = researchProgress(state);
  return (
    <Modal title="Araştırma" onClose={onClose} size="lg">
      <p className="note">
        Araştırmalar kalıcı iyileştirmeler getirir. Bedeli peşin ödenir, süresi dolunca etkisi başlar; aynı anda tek konu çalışılır.
        Tamamlanan: {state.research.done.length}/{RESEARCH.length}.
      </p>
      {active && activeDef ? (
        <div className="callout tone-good" data-research-active={active.id}>
          <IconFlask />
          <span>
            <strong>{activeDef.name}</strong> araştırılıyor: %{Math.round(progress * 100)} · kalan {duration(Math.max(0, active.endMinute - state.minute))}
            <Meter value={progress} tone="accent" label="Araştırma ilerlemesi" text={`%${Math.round(progress * 100)}`} />
          </span>
        </div>
      ) : (
        <p className="callout tone-neutral"><IconFlask /><span>Şu an süren araştırma yok. Aşağıdan bir konu seç.</span></p>
      )}
      <div className="research-tree">
        {(Object.keys(RESEARCH_BRANCHES) as ResearchBranch[]).map((branch) => (
          <section key={branch} aria-label={RESEARCH_BRANCHES[branch].name}>
            <h3 className="sub">{RESEARCH_BRANCHES[branch].name}</h3>
            <p className="group-hint">{RESEARCH_BRANCHES[branch].hint}</p>
            <ol className="research-branch">
              {RESEARCH.filter((r) => r.branch === branch).map((r) => {
                const done = state.research.done.includes(r.id);
                const running = active?.id === r.id;
                const blocker = done || running ? null : researchBlocker(state, r.id);
                const poor = state.mode !== 'serbest' && state.money + 1e-6 < r.cost;
                const status = done ? 'done' : running ? 'running' : blocker ? 'locked' : 'open';
                return (
                  <li key={r.id} className={`research-node is-${status}`} data-research={r.id} data-research-status={status}>
                    <strong>{r.name}</strong>
                    <span>{r.desc}</span>
                    <span className="research-meta">{money(r.cost)} · {r.days} gün</span>
                    {done ? <span className="chip tone-good"><IconCheck /> Tamamlandı</span>
                      : running ? <span className="chip tone-accent"><IconFlask /> %{Math.round(progress * 100)}</span>
                        : (
                          <button
                            type="button" className="btn btn-xs btn-primary" data-research-start={r.id} aria-disabled={blocker !== null || poor}
                            title={blocker ?? (poor ? `${money(r.cost - state.money)} eksik.` : 'Araştırmayı başlat.')}
                            onClick={() => actions.startResearch(r.id)}
                          >{blocker ? 'Kilitli' : 'Araştır'}</button>
                        )}
                    {blocker && <small className="research-why">{blocker}</small>}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ mesajlar

const INBOX_LABEL: Record<InboxMessage['kind'], string> = { bilgi: 'Bilgi', sikayet: 'Şikâyet', tesekkur: 'Teşekkür', ceza: 'Ceza' };
const INBOX_TONE: Record<InboxMessage['kind'], Tone> = { bilgi: 'neutral', sikayet: 'warn', tesekkur: 'good', ceza: 'danger' };
const REPLY_LABEL: Record<NonNullable<InboxMessage['reply']>, string> = {
  bekliyor: 'Yanıt bekliyor', ozur: 'Özür dilendi', indirim: 'İndirim yapıldı', temsilci: 'Müşteri temsilcin yanıtladı', yanitsiz: 'Yanıtsız kaldı',
};

export function Stars({ count }: { count: number }): ReactElement {
  return (
    <span className="stars" aria-label={`${count} / 5 yıldız`}>
      {[1, 2, 3, 4, 5].map((i) => <IconStar key={i} className={i <= count ? 'is-on' : ''} />)}
    </span>
  );
}

export function InboxModal({ state, actions, onClose }: { state: GameState; actions: UiActions; onClose: () => void }): ReactElement {
  const messages = state.inbox.slice().reverse();
  const tier = reputationTier(state.reputation);
  const pending = openComplaints(state);
  const clients = Object.entries(state.clients).sort((a, b) => b[1].deals - a[1].deals);
  const day = dayOf(state.minute);
  const close = (): void => { actions.markInboxRead(); onClose(); };
  return (
    <Modal title="Müşteri mesajları" onClose={close} size="lg">
      <div className="stat-strip inbox-strip">
        <div><small>İtibar</small><strong data-rep-tier>{tier.label} <Stars count={tier.stars} /></strong></div>
        <div><small>Memnuniyet puanı</small><strong>%{Math.round(state.reputation)}</strong></div>
        <div><small>Yanıt bekleyen şikâyet</small><strong className={pending > 0 ? 'neg' : ''} data-pending>{pending}</strong></div>
        <div><small>Sadık müşteri</small><strong>{clients.filter(([, c]) => c.good >= CUSTOMER_RULES.loyalAfter && c.bannedUntilDay <= day).length}</strong></div>
      </div>
      <p className="note">{tier.hint} Şikâyetleri gün bitmeden yanıtla: özür bedavadır, indirim memnuniyeti belirgin biçimde toparlar; yanıtsız kalan şikâyet müşteriyi kırar.</p>
      <div className="cols inbox-cols">
        <section aria-label="Mesajlar">
          <h3 className="sub">Gelen kutusu ({messages.length})</h3>
          {messages.length === 0 ? <p className="empty">Henüz mesaj yok. Sözleşme imzaladığında müşterilerin buraya yazar.</p> : (
            <ol className="inbox">
              {messages.map((m) => {
                const contract = state.contracts.find((c) => c.id === m.contractId);
                const cost = contract ? contract.dailyIncome * CUSTOMER_RULES.discountRatio : 0;
                return (
                  <li key={m.id} className={`mail kind-${m.kind}${m.read ? '' : ' is-unread'}`} data-mail={m.id} data-mail-kind={m.kind}>
                    <header>
                      <span className={`chip tone-${INBOX_TONE[m.kind]}`}>{INBOX_LABEL[m.kind]}</span>
                      <strong>{m.subject}</strong>
                      <small>Gün {dayOf(m.minute)} · {clock(m.minute % 1440)}</small>
                    </header>
                    <p className="mail-from">{m.from}</p>
                    <p>{m.body}</p>
                    {m.kind === 'sikayet' && (
                      m.reply === 'bekliyor' && contract ? (
                        <div className="mail-actions">
                          <button type="button" className="btn btn-xs" data-reply={`${m.id}:ozur`} onClick={() => actions.respondComplaint(m.id, 'ozur')}>Özür dile</button>
                          <button type="button" className="btn btn-xs btn-primary" data-reply={`${m.id}:indirim`} onClick={() => actions.respondComplaint(m.id, 'indirim')}>İndirim yap · {money(cost)}</button>
                        </div>
                      ) : <span className={`chip tone-${m.reply === 'yanitsiz' ? 'warn' : 'good'}`} data-reply-state={m.reply}>{REPLY_LABEL[m.reply ?? 'yanitsiz']}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        <section aria-label="Müşteri geçmişi">
          <h3 className="sub">Müşteri geçmişi</h3>
          {clients.length === 0 ? <p className="empty">Biten sözleşme yok. Müşterilerle geçmişin burada birikir: iki iyi işten sonra müşteri sadık olur ve tekliflerinde %{Math.round((CUSTOMER_RULES.loyalBonus - 1) * 100)} fazla öder.</p> : (
            <ul className="plain clients">
              {clients.map(([name, c]) => {
                const banned = c.bannedUntilDay > day;
                const loyal = !banned && c.good >= CUSTOMER_RULES.loyalAfter;
                return (
                  <li key={name} className="line" data-client={name}>
                    <span><strong>{name}</strong> · {contactOf(name).person}<br /><small>{c.deals} iş · {c.good} memnun · {c.bad} fesih</small></span>
                    {banned ? <span className="chip tone-danger">Küs: {c.bannedUntilDay - day} gün</span> : loyal ? <span className="chip tone-good"><IconStar /> Sadık</span> : <span className="chip">Tanıdık</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}


// ------------------------------------------------------------------ hedefler ve başarımlar

export function ProgressModal({ state, snap, onClose }: { state: GameState; snap: Snapshot; onClose: () => void }): ReactElement {
  const total = CAREER_STAGES.length;
  const table = standings(state, snap.nominal);
  const mine = table.find((row) => row.player);
  const market = state.rivals.market;
  const scenario = findScenario(state.scenario?.id);
  const left = scenarioDaysLeft(state);
  return (
    <Modal title="Hedefler ve başarımlar" onClose={onClose} size="lg">
      <p className="note">
        {state.mode === 'serbest' ? 'Serbest mod' : `Kariyer modu, zorluk: ${DIFFICULTIES[state.difficulty].label}`}. Hedefler sırayla açılır; her birinde bütün koşullar birlikte tutmalıdır. Dördüncü hedef oyunun ana hedefidir; sonrakiler büyüme hedefleridir.
      </p>
      {scenario && state.scenario && (
        <section className={`scenario-box is-${state.scenario.result}`} data-scenario={scenario.id} data-scenario-result={state.scenario.result}>
          <h3 className="sub">Senaryo: {scenario.title}</h3>
          <p>{scenario.story}</p>
          <div className="stage-meters">
            {requirementItems(scenario.goals, state, snap.nominal).map((item) => (
              <Meter key={item.key} value={item.ratio} tone={item.ok ? 'good' : 'accent'} label={item.label} text={`${item.label}: ${item.have} / ${item.need}`} />
            ))}
          </div>
          <span className="plan-meta" data-scenario-status>
            {state.scenario.result === 'suruyor'
              ? `Süre ${scenario.days} gün; kalan ${left} gün. Hedef: ${stageBrief(scenario.goals)}.`
              : state.scenario.result === 'kazanildi'
                ? `Tamamlandı: ${state.scenario.resultDay}. günde hedefe ulaşıldı.`
                : 'Başarısız: süre doldu ya da tesis iflas etti. Tesisi işletmeye devam edebilirsin.'}
          </span>
          <span className="plan-meta">İpucu: {scenario.tip}</span>
        </section>
      )}
      <h3 className="sub">Kariyer hedefleri <span className="count">{Math.min(state.stage, total)}/{total}</span></h3>
      <ol className="stages">
        {CAREER_STAGES.map((stage, i) => {
          const status = i < state.stage ? 'done' : i === state.stage ? 'now' : 'next';
          const items = status === 'now' ? requirementItems(stage, state, snap.nominal) : [];
          return (
            <li key={stage.title} className={`stage is-${status}`} data-stage={i} data-stage-status={status}>
              <span className="stage-mark" aria-hidden="true">{status === 'done' ? <IconCheck /> : i + 1}</span>
              <div className="stage-body">
                <strong>{stage.title}{i === MAIN_GOAL_INDEX ? ' (ana hedef)' : ''}</strong>
                <span className="plan-meta">{stageBrief(stage)}{status === 'done' ? ' · tamamlandı' : ''}</span>
                {status === 'now' && (
                  <div className="stage-meters">
                    {items.map((item) => (
                      <Meter key={item.key} value={item.ratio} tone={item.ok ? 'good' : 'accent'} label={item.label} text={`${item.label}: ${item.have} / ${item.need}`} />
                    ))}
                    <span className="plan-meta">Şu an: {items.map((item) => `${item.label.toLocaleLowerCase('tr-TR')} ${item.have}`).join(', ')}.</span>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <h3 className="sub">Bölge sıralaması <span className="count" data-rank={mine?.rank ?? table.length}>{mine?.rank ?? table.length}/{table.length}</span></h3>
      <p className="note">
        Puan = kapasite × müşteri memnuniyeti. Rakipler her gün büyür; bölge liderine gelen teklifler %{Math.round((RIVAL_RULES.leaderBonus - 1) * 100)} daha çok öder.
        Rakip arızası ve fiyat kırma gibi piyasa olayları {RIVAL_RULES.marketFromDay}. günden sonra başlar.
      </p>
      {market && (
        <p className={`callout ${market.factor >= 1 ? 'tone-good' : 'tone-warn'}`} data-market={market.kind}>
          <IconWarn />
          <span>
            {findRival(market.rivalId)?.name ?? 'Bir rakip'} {market.kind === 'kampanya' ? 'fiyat kırdı' : 'kesinti yaşadı'}: gelen yeni teklifler %{Math.abs(Math.round((market.factor - 1) * 100))} daha {market.factor >= 1 ? 'çok' : 'az'} ödüyor (Gün {market.untilDay} başına kadar).
          </span>
        </p>
      )}
      <ol className="ranks">
        {table.map((row) => (
          <li key={row.id} className={`rank-row${row.player ? ' is-me' : ''}`} data-rank-row={row.id} data-rank-player={row.player ? '1' : '0'}>
            <span className="rank-no">{row.rank}</span>
            <span className="rank-dot" style={{ background: `#${row.color.toString(16).padStart(6, '0')}` }} aria-hidden="true" />
            <span className="rank-name">
              <strong>{row.name}{row.player ? ' (sen)' : ''}</strong>
              <span className="plan-meta">{row.player ? 'Senin tesisin' : findRival(row.id)?.motto}</span>
            </span>
            <span className="rank-num">{num(row.cpu)} çekirdek</span>
            <span className="rank-num">%{row.reputation}</span>
            <span className="rank-score">{num(row.score)} puan</span>
          </li>
        ))}
      </ol>
      <h3 className="sub">Başarımlar <span className="count">{state.achievements.length}/{ACHIEVEMENTS.length}</span></h3>
      <ul className="ach-list">
        {ACHIEVEMENTS.map((a) => {
          const got = state.achievements.find((x) => x.id === a.id);
          return (
            <li key={a.id} className={`ach${got ? ' is-got' : ''}`} data-achievement={a.id} data-got={got ? '1' : '0'}>
              <IconStar />
              <div>
                <strong>{a.title}</strong>
                <span>{a.desc}</span>
                <span className="plan-meta">{got ? `Kazanıldı: Gün ${got.day}` : 'Henüz kazanılmadı'}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
