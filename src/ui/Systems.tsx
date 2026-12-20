/** Ağ, arıza araştırma, şirket ve tesis yönetimi pencereleri. */
import { useState, type ReactElement } from 'react';
import { ISP_PLANS, objectDisplayName } from '../sim/catalog';
import { COMPANY_COLORS, COMPANY_LOGOS, companyHex } from '../sim/company';
import { CONFIG, OBJECTS, ROOMS, STAFF, STAFF_ROLES } from '../sim/config';
import { usedSlots } from '../sim/capacity';
import { dayOf, objectLabel, type Snapshot } from '../sim/engine';
import { PART_EFFECT, PART_KINDS, PART_LABEL, incidentText, readingFlags, replaceCost, serverReadings } from '../sim/faults';
import { clock, duration, kw, money, num, percent, temp } from '../sim/format';
import type { GameState, Incident, PartKind, PlacedObject, ServerUnit } from '../sim/types';
import { IconCheck, IconPower, IconSnow, IconWarn, IconWrench } from './icons';
import { Meter, Modal, Row } from './common';
import { templateRows } from './Servers';
import type { UiActions } from './types';

interface Props { state: GameState; snap: Snapshot; actions: UiActions; onClose: () => void }

function racksOf(state: GameState): PlacedObject[] {
  return state.objects.filter((o) => OBJECTS[o.type].kind === 'rack');
}

// ------------------------------------------------------------------ ağ

export function NetworkModal({ state, snap, actions, onClose }: Props): ReactElement {
  const net = snap.net;
  const ratio = net.capacityMbps > 0 ? snap.demand.net / net.capacityMbps : snap.demand.net > 0 ? 2 : 0;
  return (
    <Modal title="Ağ" onClose={onClose} size="lg">
      <div className="cols">
        <section>
          <h3 className="sub">Durum</h3>
          <dl className="rows">
            <Row label="Müşterilere sunulan hız" tone={ratio > 1 ? 'danger' : 'neutral'}>{num(net.capacityMbps)} Mbps</Row>
            <Row label="Sözleşmelerin istediği">{num(snap.demand.net)} Mbps</Row>
            <Row label="İnternet hattı">{net.planId ? `${num(net.ispMbps)} Mbps` : net.legacy ? `Yerleşik hat · ${CONFIG.network.legacyMbps} Mbps` : 'Yok'}</Row>
            <Row label="Anahtarların toplam hızı">{num(net.switchMbps)} Mbps</Row>
          </dl>
          <Meter value={Math.min(1, ratio)} tone={ratio > 1 ? 'danger' : ratio > 0.85 ? 'warn' : 'accent'} label="Ağ kullanımı" text={`${num(snap.demand.net)} / ${num(net.capacityMbps)} Mbps`} />
          <p className="note">Sunulan hız, internet hattı ile kullanılan anahtarların hızından küçük olanıdır. Raflar en yakın boş anahtar girişine kendiliğinden bağlanır; kablolar tavandan görünür.</p>
          {snap.netProblem && <p className="callout tone-warn" role="status"><IconWarn /><span>{snap.netProblem}</span></p>}

          <h3 className="sub">Anahtarlar</h3>
          {net.switches.length === 0 ? (
            <p className="empty">{net.legacy ? 'Eski kayıttan gelen tesis yerleşik hattı kullanıyor. Daha fazla hız için anahtar yerleştir ve bir tarife seç.' : 'Henüz anahtar yok. Satın al panelinden “Ağ” bölümüne bak.'}</p>
          ) : (
            <ul className="plain">
              {net.switches.map((sw) => {
                const obj = state.objects.find((o) => o.id === sw.id);
                return (
                  <li key={sw.id} className="line">
                    <button type="button" className="linkish" onClick={() => { actions.select(sw.id); onClose(); }}>{obj ? objectLabel(obj).replace(OBJECTS[obj.type].name, objectDisplayName(obj.type, OBJECTS[obj.type].name, state.settings.realNames)) : 'Anahtar'}</button>
                    <span>{sw.used} / {sw.ports} giriş · {num(sw.mbps)} Mbps{obj && !obj.enabled ? ' · kapalı' : ''}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {net.unconnected.length > 0 && (
            <p className="callout tone-warn"><IconWarn /><span>
              Ağa bağlı olmayan raflar: {net.unconnected.map((id) => { const o = state.objects.find((x) => x.id === id); return o ? objectLabel(o) : id; }).join(', ')}. Bu raflardaki sunucular iş alamaz; yeni bir anahtar yerleştir.
            </span></p>
          )}
        </section>
        <section>
          <h3 className="sub">İnternet tarifesi</h3>
          <ul className="plans">
            {ISP_PLANS.map((plan) => {
              const current = state.net.plan === plan.id;
              return (
                <li key={plan.id} className={`plan${current ? ' is-current' : ''}`} data-plan={plan.id}>
                  <div>
                    <strong>{plan.name.fict}</strong>
                    <span>{plan.note} Günlük {money(plan.dailyCost)} · kurulum {money(plan.setupFee)}</span>
                  </div>
                  {current ? <span className="chip tone-good"><IconCheck /> Kullanılıyor</span> : (
                    <button type="button" className="btn btn-xs" onClick={() => actions.setIspPlan(plan.id)}>Geç</button>
                  )}
                </li>
              );
            })}
          </ul>
          {state.net.plan && <button type="button" className="btn btn-xs" onClick={() => actions.setIspPlan(null)}>Tarifeyi iptal et</button>}
        </section>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ arıza araştırma

const HINTS: { level: 0 | 1 | 2; name: string; text: string }[] = [
  { level: 0, name: 'Rehberli', text: 'Arızalı sunucu ve parça doğrudan söylenir.' },
  { level: 1, name: 'Dengeli', text: 'Yalnızca raf söylenir; parçayı ölçümlerden sen bulursun.' },
  { level: 2, name: 'Uzman', text: 'Yalnızca belirti söylenir; rafı da sen bulursun.' },
];

function find(state: GameState, inc: Incident): { rack: PlacedObject; server: ServerUnit; index: number } | null {
  const rack = state.objects.find((o) => o.id === inc.rackId);
  const index = rack ? rack.servers.findIndex((s) => s.id === inc.serverId) : -1;
  const server = rack?.servers[index];
  return rack && server ? { rack, server, index } : null;
}

export function FaultsModal({ state, snap, actions, onClose }: Props): ReactElement {
  const level = state.settings.hintLevel;
  const [openId, setOpenId] = useState<number | null>(state.incidents[0]?.id ?? null);
  const [guess, setGuess] = useState<{ server: number; part: PartKind } | null>(null);
  const incident = state.incidents.find((i) => i.id === openId) ?? state.incidents[0] ?? null;
  const where = incident ? find(state, incident) : null;
  const known = !!incident && incident.diagnosed;
  // İncelenecek sunucular: yardım seviyesine göre daralır.
  const scope: { rack: PlacedObject; server: ServerUnit; index: number }[] = [];
  if (incident && where) {
    const racks = level === 2 && !known ? racksOf(state) : [where.rack];
    for (const rack of racks) rack.servers.forEach((server, index) => { if (known ? server.id === incident.serverId : true) scope.push({ rack, server, index }); });
  }
  return (
    <Modal title="Arıza araştırma" onClose={onClose} size="lg">
      <div className="hint-levels" role="radiogroup" aria-label="Yardım seviyesi">
        {HINTS.map((h) => (
          <button key={h.level} type="button" role="radio" aria-checked={level === h.level} className={`seg${level === h.level ? ' is-on' : ''}`} data-hint={h.level} onClick={() => actions.setSettings({ hintLevel: h.level })} title={h.text}>
            {h.name}
          </button>
        ))}
        <label className="check">
          <input type="checkbox" checked={state.settings.autoTechnician} onChange={(e) => actions.setSettings({ autoTechnician: e.target.checked })} />
          Arızada teknisyeni kendiliğinden çağır ({money(CONFIG.economy.technicianFee)})
        </label>
      </div>
      <p className="note">{HINTS[level]?.text} Yeni arızalar bu seviyeye göre bildirilir.</p>

      {state.incidents.length === 0 ? (
        <p className="empty">Açık arıza yok. Parçalar zamanla yıpranır; sıcak ve yüklü sunucular daha çabuk eskir. Bir parça bozulmadan önce burada belirti görürsün.</p>
      ) : (
        <div className="cols faults">
          <ul className="plain incident-list" aria-label="Açık arızalar">
            {state.incidents.map((inc) => {
              const w = find(state, inc);
              const text = incidentText(inc, { rackLabel: w ? objectLabel(w.rack) : '?', serverIndex: (w?.index ?? 0) + 1, serverName: w?.server.spec.name ?? '', health: Math.round(w?.server.parts[inc.part] ?? 0) }, inc.diagnosed ? 0 : level);
              return (
                <li key={inc.id}>
                  <button type="button" className={`incident${incident?.id === inc.id ? ' is-on' : ''} tone-${inc.failed ? 'danger' : 'warn'}`} data-incident={inc.id} onClick={() => { setOpenId(inc.id); setGuess(null); }}>
                    <span className={`chip tone-${inc.failed ? 'danger' : 'warn'}`}>{inc.failed ? 'Arıza' : 'Belirti'}</span>
                    <span>{text}</span>
                    <small>Gün {dayOf(inc.startedMinute)}, {clock(inc.startedMinute % 1440)}{inc.technicianEta !== null ? ` · teknisyen ${duration(Math.max(0, inc.technicianEta - state.minute))} sonra bitirir` : ''}</small>
                  </button>
                </li>
              );
            })}
          </ul>
          {incident && where && (
            <section className="probe" aria-label="Ölçümler">
              <h3 className="sub">Ölçümler</h3>
              <p className="note">Normal değerler: çıkış havası raf sıcaklığının en çok 16 °C üstü, disk hatası %0,1 altı, güç dalgalanması 60 mV altı. Sapmalar: sıcak çıkış → fan, disk hatası → disk, dalgalanma → güç kaynağı.</p>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Sunucu</th><th>Çıkış havası</th><th>Disk hatası</th><th>Dalgalanma</th><th>Şüphe</th></tr></thead>
                  <tbody>
                    {scope.map(({ rack, server, index }) => {
                      const rt = snap.racks[rack.id]?.temp ?? CONFIG.thermal.ambient;
                      const r = serverReadings(server, rt, snap.load);
                      const flags = readingFlags(r, rt, server.parts);
                      return (
                        <tr key={server.id} data-probe={server.id}>
                          <th scope="row">{objectLabel(rack)} › {index + 1}. {server.spec.name}</th>
                          <td className={flags.fan ? 'bad' : ''}>{temp(r.exhaust)}</td>
                          <td className={flags.disk ? 'bad' : ''}>%{num(r.diskErrors, 2)}</td>
                          <td className={flags.psu ? 'bad' : ''}>{num(r.ripple)} mV</td>
                          <td>
                            {PART_KINDS.map((part) => (
                              <button key={part} type="button" className={`btn btn-xs${guess?.server === server.id && guess.part === part ? ' is-on' : ''}`} aria-pressed={guess?.server === server.id && guess.part === part} data-guess={`${server.id}:${part}`} onClick={() => setGuess({ server: server.id, part })}>
                                {PART_LABEL[part]}
                              </button>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {known ? (
                <p className="callout tone-accent"><IconCheck /><span>Teşhis: {objectLabel(where.rack)} › {where.index + 1}. sunucunun {PART_LABEL[incident.part].toLocaleLowerCase('tr-TR')} parçası. {PART_EFFECT[incident.part]}</span></p>
              ) : (
                <p className="note">Şüphelendiğin sunucu ve parçayı seç, sonra teşhisi doğrula ya da doğrudan parçayı değiştir. Yanlış parçayı değiştirirsen para boşa gider.</p>
              )}
              <div className="probe-actions">
                {!known && (
                  <button type="button" className="btn" data-action="diagnose" aria-disabled={!guess} onClick={() => { if (guess) actions.diagnose(incident.id, guess.server, guess.part); }}>
                    Teşhisi doğrula
                  </button>
                )}
                {(() => {
                  const target = known ? { rack: where.rack, server: where.server, part: incident.part } : guess ? (() => { const hit = scope.find((x) => x.server.id === guess.server); return hit ? { rack: hit.rack, server: hit.server, part: guess.part } : null; })() : null;
                  return (
                    <button type="button" className="btn btn-primary" data-action="replace" aria-disabled={!target} onClick={() => { if (target) actions.replacePart(target.rack.id, target.server.id, target.part); }}>
                      <IconWrench /> {target ? `${PART_LABEL[target.part]} değiştir · ${money(replaceCost(target.server, target.part))}` : 'Parçayı değiştir'}
                    </button>
                  );
                })()}
                <button type="button" className="btn" data-action="technician" aria-disabled={incident.technicianEta !== null} onClick={() => actions.callTechnician(incident.id)} title={`Teknisyen ${duration(CONFIG.economy.technicianMinutes)} içinde sorunu bulur ve parçayı değiştirir.`}>
                  {incident.technicianEta !== null ? 'Teknisyen yolda' : `Teknisyen çağır · ${money(CONFIG.economy.technicianFee)} + parça`}
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ şirket

/** Basit, özgün çizgi logolar (24×24). */
const LOGO_PATHS: Record<string, string> = {
  katman: 'M12 3 3 8l9 5 9-5-9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
  altigen: 'M12 2.5 20.2 7.2v9.6L12 21.5 3.8 16.8V7.2L12 2.5ZM12 8v8M8 10v4M16 10v4',
  halka: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z',
  ucgen: 'M12 3 21.5 20h-19L12 3ZM12 10l4 7H8l4-7Z',
  kafes: 'M4 4h16v16H4V4ZM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
};

export function Logo({ logo, color, size = 28 }: { logo: string; color: string; size?: number }): ReactElement {
  const path = LOGO_PATHS[logo] ?? LOGO_PATHS.katman ?? '';
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

const KIND_LABEL: Record<string, string> = { gorev: 'Görev', kriz: 'Kriz', yorum: 'Müşteri', donum: 'Dönüm noktası' };

export function CompanyModal({ state, actions, onClose }: Props): ReactElement {
  const [name, setName] = useState(state.company.name);
  const hex = companyHex(state.company.color);
  const entries = state.chronicle.slice().reverse();
  return (
    <Modal title="Şirket" onClose={onClose} size="lg">
      <div className="cols">
        <section>
          <h3 className="sub">Kimlik</h3>
          <div className="brand-preview"><Logo logo={state.company.logo} color={hex} size={40} /><strong style={{ color: hex }}>{state.company.name}</strong></div>
          <form className="field-inline" onSubmit={(e) => { e.preventDefault(); actions.setCompany({ name }); }}>
            <label htmlFor="co-name">Şirket adı</label>
            <input id="co-name" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn btn-xs" disabled={name.trim() === '' || name.trim() === state.company.name}>Kaydet</button>
          </form>
          <p className="field-label" id="co-color">Renk</p>
          <div className="swatches" role="radiogroup" aria-labelledby="co-color">
            {Object.entries(COMPANY_COLORS).map(([id, c]) => (
              <button key={id} type="button" role="radio" aria-checked={state.company.color === id} aria-label={c.label} title={c.label} className={`swatch${state.company.color === id ? ' is-on' : ''}`} style={{ background: c.hex }} data-color={id} onClick={() => actions.setCompany({ color: id })} />
            ))}
          </div>
          <p className="field-label" id="co-logo">Logo</p>
          <div className="swatches" role="radiogroup" aria-labelledby="co-logo">
            {Object.keys(COMPANY_LOGOS).map((id) => (
              <button key={id} type="button" role="radio" aria-checked={state.company.logo === id} aria-label={`Logo: ${COMPANY_LOGOS[id] ?? id}`} title={COMPANY_LOGOS[id] ?? id} className={`logo-pick${state.company.logo === id ? ' is-on' : ''}`} data-logo={id} onClick={() => actions.setCompany({ logo: id })}>
                <Logo logo={id} color={hex} />
              </button>
            ))}
          </div>
          <p className="note">Renk, rafların üst ışık şeridinde ve arayüzdeki şirket adında kullanılır.</p>

          <h3 className="sub">Hatıra rafı</h3>
          {state.mementos.length === 0 ? (
            <p className="empty">Henüz hatıra yok. Bir sunucuyu sökerken “Hatıra olarak sakla”yı seçersen burada kalır. İlk sunucun buraya çok yakışır.</p>
          ) : (
            <ul className="plain">
              {state.mementos.map((m, i) => (
                <li key={i} className="line"><span><strong>{m.name}</strong> · Gün {m.day} — {m.note}</span>
                  <button type="button" className="btn btn-xs" onClick={() => actions.removeMemento(i)}>Kaldır</button></li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="sub">Şirket geçmişi</h3>
          {entries.length === 0 ? <p className="empty">Geçmiş henüz boş. Tamamlanan görevler, atlatılan krizler ve müşteri yorumları burada birikir.</p> : (
            <ol className="chronicle">
              {entries.map((e, i) => (
                <li key={i} className={`kind-${e.kind}`}>
                  <small>Gün {dayOf(e.minute)} · {KIND_LABEL[e.kind] ?? e.kind}</small>
                  <strong>{e.title}</strong>
                  <p>{e.text}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ tesis yönetimi

export function FacilityModal({ state, snap, actions, onClose }: Props): ReactElement {
  const racks = racksOf(state);
  const rows = templateRows(state);
  const [tpl, setTpl] = useState(rows[0]?.ref ?? 'eco');
  const coolers = state.objects.filter((o) => OBJECTS[o.type].kind === 'cooler');
  const coolersOn = coolers.filter((o) => o.enabled).length;
  const busy = state.incidents.filter((i) => i.technicianEta !== null).length;
  return (
    <Modal title="Tesis yönetimi" onClose={onClose} size="lg">
      <div className="stat-strip">
        <div><small>Güç</small><strong>{kw(snap.power.demandKw)} / {kw(snap.power.capacityKw)}</strong></div>
        <div><small>Isı / soğutma</small><strong>{kw(snap.heatKw)} / {kw(snap.coolingKw)}</strong></div>
        <div><small>Altyapı ısısı</small><strong>{kw(snap.infraHeatKw)}</strong></div>
        <div><small>Oda sıcaklığı</small><strong>{temp(snap.roomTemp)}</strong></div>
        <div><small>Günlük elektrik</small><strong>{money(snap.dailyElectricity)}</strong></div>
        <div><small>Etkin uyarı</small><strong data-alerts>{snap.alertCount} · {state.incidents.length} arıza{busy > 0 ? ` (${busy} teknisyende)` : ''}</strong></div>
      </div>
      <h3 className="sub">Odalar</h3>
      <ul className="plans rooms">
        {ROOMS.map((room) => {
          const locked = room.price !== undefined && !state.unlocked.includes(room.id);
          const count = state.objects.filter((o) => o.x >= room.x0 && o.x <= room.x1 && o.z >= room.z0 && o.z <= room.z1).length;
          return (
            <li key={room.id} className={`plan${locked ? '' : ' is-current'}`} data-room={room.id}>
              <div>
                <strong>{room.name}</strong>
                <span>{room.hint}</span>
                <span>{room.x1 - room.x0 + 1}×{room.z1 - room.z0 + 1} kare · {locked ? 'kilitli' : `${count} nesne`}</span>
              </div>
              {locked ? (
                <button type="button" className="btn btn-xs btn-primary" data-unlock={room.id} onClick={() => actions.unlockRoom(room.id)}>Satın al · {money(room.price ?? 0)}</button>
              ) : <span className="chip tone-good"><IconCheck /> Açık</span>}
            </li>
          );
        })}
      </ul>
      <h3 className="sub">Ekip</h3>
      <p className="note">Çalışanlar isteğe bağlıdır: işe alırsan o işi senin yerine yapar ve her gün maaş alır. İstediğin an çıkarabilirsin. Her çalışana operasyon odasında bir Çalışma Masası gerekir (masa {state.objects.filter((o) => o.type === 'desk').length}, ekip {state.staff.length}).{snap.dailyWages > 0 ? ` Toplam maaş: günde ${money(snap.dailyWages)}.` : ''}</p>
      <ul className="plans staff">
        {STAFF_ROLES.map((role) => {
          const def = STAFF[role];
          const hired = state.staff.includes(role);
          return (
            <li key={role} className={`plan${hired ? ' is-current' : ''}`} data-staff={role}>
              <div>
                <strong>{def.name}</strong>
                <span>{def.desc}</span>
                <span>Maaş günde {money(def.wage)} · işe alım {money(def.hireFee)}</span>
              </div>
              {hired ? (
                <button type="button" className="btn btn-xs" data-fire={role} onClick={() => actions.fireStaff(role)}>İşten çıkar</button>
              ) : (
                <button type="button" className="btn btn-xs btn-primary" data-hire={role} onClick={() => actions.hireStaff(role)}>İşe al</button>
              )}
            </li>
          );
        })}
      </ul>
      <h3 className="sub">Raflar ve toplu işlemler</h3>
      <div className="bulk">
        <label htmlFor="bulk-tpl">Toplu kurulum şablonu</label>
        <select id="bulk-tpl" value={tpl} onChange={(e) => setTpl(e.target.value)}>
          {rows.map((r) => <option key={r.ref} value={r.ref}>{r.name} · {money(r.spec.price)}</option>)}
        </select>
        <button type="button" className="btn btn-xs" onClick={() => actions.setAllCoolers(true)} disabled={coolers.length === 0 || coolersOn === coolers.length}><IconSnow /> Tüm soğutucuları aç</button>
        <button type="button" className="btn btn-xs" onClick={() => actions.setAllCoolers(false)} disabled={coolersOn === 0}><IconSnow /> Tümünü kapat</button>
      </div>
      {racks.length === 0 ? <p className="empty">Henüz raf yok.</p> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Raf</th><th>Sunucu</th><th>Sıcaklık</th><th>Güç</th><th>Ağ</th><th>Toplu işlem</th></tr></thead>
            <tbody>
              {racks.map((rack) => {
                const info = snap.racks[rack.id];
                const def = OBJECTS[rack.type];
                const slots = 'slots' in def ? def.slots ?? 0 : 0;
                const anyOn = rack.servers.some((s) => s.enabled);
                return (
                  <tr key={rack.id} data-facility-rack={rack.id}>
                    <th scope="row"><button type="button" className="linkish" onClick={() => { actions.select(rack.id); onClose(); }}>{objectLabel(rack)}</button></th>
                    <td>{rack.servers.length} sunucu · {usedSlots(rack)}/{slots} yuva{info && info.failed > 0 ? ` · ${info.failed} arızalı` : ''}</td>
                    <td className={info && (info.band === 'hot' || info.band === 'critical') ? 'bad' : ''}>{temp(info?.temp ?? CONFIG.thermal.ambient)}</td>
                    <td>{kw(info?.powerKw ?? 0)}</td>
                    <td className={info && !info.connected ? 'bad' : ''}>{info?.connected ? 'Bağlı' : 'Bağlı değil'}</td>
                    <td>
                      <button type="button" className="btn btn-xs" data-bulk-fill={rack.id} disabled={usedSlots(rack) >= slots} onClick={() => actions.fillRack(rack.id, tpl)}>Doldur</button>
                      <button type="button" className="btn btn-xs" disabled={rack.servers.length === 0} onClick={() => actions.setRackPower(rack.id, !anyOn)}><IconPower /> {anyOn ? 'Kapat' : 'Aç'}</button>
                      {state.staff.includes('teknisyen') && (
                        <button type="button" className={`btn btn-xs${state.techRackId === rack.id ? ' is-on' : ''}`} aria-pressed={state.techRackId === rack.id} data-tech-rack={rack.id} onClick={() => actions.assignTechnician(state.techRackId === rack.id ? null : rack.id)}><IconWrench /> {state.techRackId === rack.id ? 'Teknisyen burada' : 'Teknisyeni ata'}</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="note">Hizmet düzeyi {percent(snap.service)} · {snap.runningServers}/{snap.serverCount} sunucu çalışıyor.</p>
    </Modal>
  );
}
