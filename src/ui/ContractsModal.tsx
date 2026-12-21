import { useState, type ReactElement } from 'react';
import { CONFIG, CUSTOMER_RULES } from '../sim/config';
import { contactOf, reputationTier } from '../sim/customers';
import { refreshOffersBlocker } from '../sim/actions';
import { previewService, RESOURCE_KEYS, RESOURCE_LABEL, RESOURCE_UNIT } from '../sim/capacity';
import { PROFILES, unmetServiceText, slaInfo } from '../sim/contracts';
import type { Snapshot } from '../sim/engine';
import { duration, money, num, percent } from '../sim/format';
import type { ContractOffer, GameState } from '../sim/types';
import { Meter, Modal, type Tone } from './common';
import { IconCheck, IconStar, IconWarn } from './icons';
import type { UiActions } from './types';

interface Props {
  state: GameState;
  snap: Snapshot;
  actions: UiActions;
  onClose: () => void;
}

function OfferCard({ offer, state, snap, actions }: { offer: ContractOffer; state: GameState; snap: Snapshot; actions: UiActions }): ReactElement {
  const [armed, setArmed] = useState(false);
  const preview = previewService(snap.demand, snap.effective, offer.req);
  const fits = preview.ratio >= CONFIG.contracts.fullServiceAt;
  const daysLeft = Math.max(0, offer.expiresDay - snap.day);
  const profile = PROFILES[offer.profile];
  return (
    <article className={`offer${fits ? '' : ' is-short'}`} data-offer={offer.id}>
      <header>
        <div>
          <h4>{offer.customer}</h4>
          <p className="offer-blurb">{offer.blurb}</p>
          <p className="active-contact">Muhatap: {contactOf(offer.customer).person}, {contactOf(offer.customer).role}</p>
        </div>
        <span className="chips">
          {offer.loyal && <span className="chip tone-good" data-loyal title="Daha önce iki işini memnun bitirdiğin müşteri: bu teklifte daha çok ödüyor."><IconStar /> Sadık müşteri</span>}
          <span className="chip tone-accent" title={profile.hint}>{profile.label}</span>
          <span className="chip" title={slaInfo(offer.sla).text}>Güvenilirlik {slaInfo(offer.sla).label}</span>
        </span>
      </header>

      <table className="cmp">
        <caption className="sr-only">Kapasite karşılaştırması</caption>
        <thead>
          <tr><th scope="col">Kaynak</th><th scope="col">İstenen</th><th scope="col">Boşta olan</th><th scope="col">Durum</th></tr>
        </thead>
        <tbody>
          {RESOURCE_KEYS.filter((key) => offer.req[key] > 0).map((key) => {
            const free = Math.max(0, snap.effective[key] - snap.demand[key]);
            const ok = free + 1e-9 >= offer.req[key];
            return (
              <tr key={key} className={ok ? '' : 'is-short'}>
                <th scope="row">{RESOURCE_LABEL[key]}</th>
                <td>{num(offer.req[key], 1)} {RESOURCE_UNIT[key]}</td>
                <td>{num(free, 1)} {RESOURCE_UNIT[key]}</td>
                <td>
                  {ok ? <span className="cmp-ok"><IconCheck /> Yeter</span> : <span className="cmp-bad"><IconWarn /> {num(offer.req[key] - free, 1)} eksik</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <dl className="offer-facts">
        <div><dt>Günlük gelir</dt><dd className="pos">{money(offer.dailyIncome)}</dd></div>
        <div><dt>Süre</dt><dd>{offer.durationDays} gün</dd></div>
        <div><dt>Toplam</dt><dd>{money(offer.dailyIncome * offer.durationDays)}</dd></div>
        <div><dt>Teklif süresi</dt><dd>{daysLeft <= 1 ? 'Bugün bitiyor' : `${daysLeft} gün`}</dd></div>
      </dl>
      <p className="offer-risk">{unmetServiceText(offer)} Hizmet imzadan sonra {CUSTOMER_RULES.startGraceHours} saat içinde tam başlamazsa geciken her saat için gecikme cezası, günün ortalaması sözün altında kalırsa SLA cezası kesilir.</p>

      {fits ? (
        <button type="button" className="btn btn-primary btn-block" onClick={() => actions.acceptOffer(offer.id)} data-accept>
          Kabul et
        </button>
      ) : (
        <div className="offer-warn" role="group" aria-label="Yetersiz kapasite uyarısı">
          <p>
            <IconWarn />
            <span>
              Kapasiten yetmiyor. Kabul edersen tüm müşterilere hizmet <strong>{percent(preview.ratio)}</strong> seviyesine düşer:
              gelirlerin aynı oranda azalır ve memnuniyet her gün erir. Önce kapasite eklemen daha güvenli.
            </span>
          </p>
          {armed ? (
            <div className="offer-confirm">
              <button type="button" className="btn" onClick={() => setArmed(false)}>Vazgeç</button>
              <button type="button" className="btn btn-danger" onClick={() => actions.acceptOffer(offer.id)} data-accept-risky>Riski alıyorum, kabul et</button>
            </div>
          ) : (
            <button type="button" className="btn btn-block" onClick={() => setArmed(true)} data-accept-anyway>Yine de kabul et…</button>
          )}
        </div>
      )}
    </article>
  );
}

function MissionSection({ state, snap, actions }: { state: GameState; snap: Snapshot; actions: UiActions }): ReactElement | null {
  const offer = state.missionOffer;
  const active = state.mission;
  if (!offer && !active) return null;
  const m = active ?? offer;
  if (!m) return null;
  const started = !!active && state.minute >= active.startMinute;
  const avg = active && active.ticks > 0 ? active.serviceAcc / active.ticks : 1;
  return (
    <section className="mission" aria-label="Özel görev" data-mission={active ? 'active' : 'offer'}>
      <header>
        <div><small>Özel görev · {m.customer}</small><h3>{m.title}</h3></div>
        <span className="chip tone-accent">{PROFILES[m.profile]?.label}</span>
      </header>
      <p className="mission-story">{m.story}</p>
      <table className="cmp">
        <caption className="sr-only">Görev gereksinimleri</caption>
        <thead><tr><th scope="col">Kaynak</th><th scope="col">Etkinlikte istenen</th><th scope="col">Şu an boşta</th><th scope="col">Durum</th></tr></thead>
        <tbody>
          {RESOURCE_KEYS.filter((key) => m.req[key] > 0).map((key) => {
            const free = Math.max(0, snap.effective[key] - snap.demand[key] + (snap.missionActive ? m.req[key] : 0));
            const ok = free + 1e-9 >= m.req[key];
            return (
              <tr key={key} className={ok ? '' : 'is-short'}>
                <th scope="row">{RESOURCE_LABEL[key]}</th>
                <td>{num(m.req[key], 1)} {RESOURCE_UNIT[key]}</td>
                <td>{num(free, 1)} {RESOURCE_UNIT[key]}</td>
                <td>{ok ? <span className="cmp-ok"><IconCheck /> Hazır</span> : <span className="cmp-bad"><IconWarn /> {num(m.req[key] - free, 1)} eksik</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="offer-facts">
        <div><dt>Ödül</dt><dd className="pos">{money(m.reward)}</dd></div>
        <div><dt>Hazırlık süresi</dt><dd>{m.prepDays} gün</dd></div>
        <div><dt>Etkinlik</dt><dd>{m.eventDays} gün</dd></div>
        <div><dt>{active ? (started ? 'Bitişe kalan' : 'Başlangıca kalan') : 'Teklif süresi'}</dt><dd>{active ? duration(Math.max(0, (started ? active.endMinute : active.startMinute) - state.minute)) : `${Math.max(0, (offer?.expiresDay ?? snap.day) - snap.day)} gün`}</dd></div>
      </dl>
      <p className="offer-risk">Sonuç, etkinlik boyunca ortalama hizmet düzeyine ve kesintisizliğe bağlı: %97 üstü kusursuz (tam ödül), %85 üstü kabul edilir (ödülün %60'ı), altı başarısız (ödül yok, itibar düşer). Etkinlik sırasında görevin talebi diğer müşterilerle aynı kapasiteyi paylaşır.</p>
      {active ? (
        <p className={`service-line ${started && avg < 0.97 ? 'tone-warn' : 'tone-good'}`}>
          {started ? <>Etkinlik sürüyor · şimdiye kadarki ortalama hizmet {percent(avg)}</> : <>Kabul edildi · hazırlık sürüyor. Eksik kapasiteyi etkinlik başlamadan tamamla.</>}
        </p>
      ) : (
        <div className="offer-confirm">
          <button type="button" className="btn" onClick={() => actions.declineMission()} data-mission-decline>Reddet</button>
          <button type="button" className="btn btn-primary" onClick={() => actions.acceptMission()} data-mission-accept>Görevi kabul et</button>
        </div>
      )}
    </section>
  );
}

export function ContractsModal({ state, snap, actions, onClose }: Props): ReactElement {
  const blocker = refreshOffersBlocker(state);
  return (
    <Modal title="Müşteri sözleşmeleri" onClose={onClose} size="lg">
      <p className="note" data-rep-line>İtibar: <strong>{reputationTier(state.reputation).label}</strong> (%{Math.round(state.reputation)}). {reputationTier(state.reputation).hint} Müşteri mesajları ve şikâyetler için <button type="button" className="linkish" onClick={() => actions.open('inbox')}>Mesajlar</button> penceresine bak.</p>
      <MissionSection state={state} snap={snap} actions={actions} />
      <section aria-label="Aktif sözleşmeler" className="contracts-active">
        <h3>Aktif sözleşmeler <span className="count">{state.contracts.length}</span></h3>
        {state.contracts.length === 0 ? (
          <p className="empty">Henüz müşterin yok. Aşağıdaki tekliflerden kapasitene sığan birini kabul et; gelir, simülasyon çalıştıkça işler.</p>
        ) : (
          <ul className="active-list">
            {state.contracts.map((c) => {
              const tone: Tone = c.satisfaction < 30 ? 'danger' : c.satisfaction < 60 ? 'warn' : 'good';
              return (
                <li key={c.id} className="active">
                  <div className="active-main">
                    <strong>{c.customer}{c.started === false && (
                      <span className={`chip tone-${c.lateTicks > 0 ? 'danger' : 'warn'}`} data-start-state={c.lateTicks > 0 ? 'late' : 'grace'}>
                        {c.lateTicks > 0 ? `Gecikti: ${num((c.lateTicks * CONFIG.time.tickMinutes) / 60, 1)} sa` : `Devreye alınıyor: ${duration(Math.max(0, c.startMinute + CUSTOMER_RULES.startGraceHours * 60 - state.minute))} kaldı`}
                      </span>
                    )}</strong>
                    <span className="active-contact">{contactOf(c.customer).person}, {contactOf(c.customer).role}</span>
                    <span className="active-req">{PROFILES[c.profile]?.label ?? ''} · {RESOURCE_KEYS.filter((k) => c.req[k] > 0).map((k) => `${num(c.req[k], k === 'storage' ? 1 : 0)} ${RESOURCE_UNIT[k]}`).join(' · ')} · hizmet {percent(snap.contractService[c.id] ?? 1)}</span>
                  </div>
                  <div className="active-num"><span>Gelir</span><strong>{money(c.dailyIncome * (snap.contractService[c.id] ?? 1))}/gün</strong></div>
                  <div className="active-num"><span>Kalan</span><strong>{duration(c.endMinute - state.minute)}</strong></div>
                  <div className="active-sat">
                    <span>Memnuniyet %{Math.round(c.satisfaction)}</span>
                    <Meter value={c.satisfaction / 100} tone={tone} label={`${c.customer} memnuniyeti`} text={`%${Math.round(c.satisfaction)}`} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {state.contracts.length > 0 && (
          <p className={`service-line ${snap.service < CONFIG.contracts.fullServiceAt ? 'tone-danger' : 'tone-good'}`}>
            {snap.service < CONFIG.contracts.fullServiceAt ? <IconWarn /> : <IconCheck />}
            Hizmet oranı {percent(snap.service)}
            {snap.service < CONFIG.contracts.fullServiceAt && snap.bottleneck
              ? `: ${RESOURCE_LABEL[snap.bottleneck].toLocaleLowerCase('tr-TR')} kapasitesi yetmiyor. Gelir bu oranda düşüyor.`
              : ': tüm talep karşılanıyor.'}
          </p>
        )}
      </section>

      <section aria-label="Teklifler">
        <div className="offers-head">
          <h3>Teklifler <span className="count">{state.offers.length}</span></h3>
          <button
            type="button" className="btn btn-xs" aria-disabled={blocker !== null} title={blocker ?? 'Tüm teklifleri yenileriyle değiştirir.'}
            onClick={actions.refreshOffers} data-refresh
          >
            Teklifleri yenile ({money(CONFIG.economy.refreshOffersCost)})
          </button>
        </div>
        <p className="note">
          Süresi dolan teklifler her gün başında yenisiyle değişir. Tesisin büyüdükçe ve memnuniyet arttıkça daha büyük teklifler gelir.
          {blocker && state.offersRefreshDay === snap.day ? ' Bugün elle yenileme hakkını kullandın.' : ''}
        </p>
        {state.offers.length === 0 ? (
          <p className="empty">Şu an bekleyen teklif yok. Yeni teklifler gün başında gelir.</p>
        ) : (
          <div className="offers">
            {state.offers.map((o) => <OfferCard key={o.id} offer={o} state={state} snap={snap} actions={actions} />)}
          </div>
        )}
      </section>
    </Modal>
  );
}
