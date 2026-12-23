import type { ReactElement } from 'react';
import { CONFIG, OBJECTS, type ObjectDef, roomAt } from '../sim/config';
import { freeSlots, objectResaleValue, repairCost, serverResaleValue } from '../sim/actions';
import { healthPerformance, RESOURCE_KEYS, RESOURCE_LABEL, RESOURCE_UNIT } from '../sim/capacity';
import { objectLabel, type Snapshot } from '../sim/engine';
import { kw, money, num, percent, temp } from '../sim/format';
import { powerCapacityKw } from '../sim/power';
import { TEMP_BAND_LABEL, type TempBand } from '../sim/thermal';
import { ACHIEVEMENTS, CAREER_STAGES, currentStage, requirementItems } from '../sim/progress';
import { playerRank } from '../sim/rivals';
import { findScenario, scenarioDaysLeft } from '../sim/scenarios';
import type { GameState, PlacedObject, ServerUnit } from '../sim/types';
import { objectFacts } from './BuildPanel';
import { Meter, Row, type Tone } from './common';
import { IconClose, IconPlus, IconPower, IconTrash, IconWarn, IconWrench, IconRotate } from './icons';
import { PART_KINDS, PART_LABEL, replaceCost } from '../sim/faults';
import { objectDisplayName } from '../sim/catalog';
import { ServerPicker, specLine } from './Servers';
import type { UiActions } from './types';

const BAND_TONE: Record<TempBand, Tone> = { cool: 'good', ideal: 'good', warm: 'neutral', hot: 'warn', critical: 'danger' };

function serverStatus(s: ServerUnit): { text: string; tone: Tone } {
  if (s.health <= 0) return { text: 'Arızalı', tone: 'danger' };
  if (!s.enabled) return { text: 'Kapalı', tone: 'neutral' };
  if (s.health < CONFIG.health.degradeBelow) return { text: 'Yıpranmış', tone: 'warn' };
  return { text: 'Çalışıyor', tone: 'good' };
}

function RackDetail({ state, snap, obj, actions }: { state: GameState; snap: Snapshot; obj: PlacedObject; actions: UiActions }): ReactElement {
  const def: ObjectDef = OBJECTS[obj.type];
  const info = snap.racks[obj.id];
  const slots = def.slots ?? 0;
  const used = slots - freeSlots(obj);
  const band: TempBand = info?.band ?? 'ideal';
  return (
    <>
      <dl className="rows">
        <Row label="Yuva kullanımı">{used} / {slots}</Row>
      </dl>
      <Meter value={slots > 0 ? used / slots : 0} label="Yuva kullanımı" text={`${used} / ${slots} yuva dolu`} />
      <dl className="rows">
        <Row label="Sıcaklık" tone={BAND_TONE[band]}>
          {(band === 'hot' || band === 'critical') && <IconWarn />} {temp(info?.temp ?? CONFIG.thermal.ambient)} · {TEMP_BAND_LABEL[band]}
        </Row>
        <Row label="Ürettiği ısı">{kw(info?.heatKw ?? 0)}</Row>
        <Row label="Isı kaynaklı hız">{percent(info?.thermalPerf ?? 1)}</Row>
      </dl>
      {(band === 'hot' || band === 'critical') && (
        <p className="callout tone-warn">
          <IconWarn />
          <span>
            Bu raf fazla sıcak. Yakınına soğutucu koy, bazı sunucuları kapat ya da başka rafa taşı.
            {band === 'critical' ? ' Sunucular şu anda yıpranıyor.' : ''}
          </span>
        </p>
      )}

      <h3 className="sub">Sunucular</h3>
      {obj.servers.length === 0 ? (
        <p className="empty">Bu raf boş. Aşağıdan bir sunucu seçip tak; her sunucu kapasite ekler, elektrik çeker ve ısı üretir.</p>
      ) : (
        <ul className="servers">
          {obj.servers.map((s, i) => {
            const sd = s.spec;
            const weak = PART_KINDS.filter((part) => s.parts[part] <= 0);
            const st = serverStatus(s);
            const cost = repairCost(s);
            return (
              <li key={s.id} className={`server tone-${st.tone}`} data-server={s.id}>
                <div className="server-head">
                  <span className="server-name">{i + 1}. {sd.name}</span>
                  <span className={`chip tone-${st.tone}`}>{st.text}</span>
                </div>
                <div className="server-spec">
                  {specLine(sd)} · {num(sd.powerKw, 2)} kW{sd.redundantPsu ? ' · yedekli güç' : ''}
                </div>
                {weak.length > 0 && <div className="server-parts">Bozuk parça: {weak.map((part) => PART_LABEL[part]).join(', ')}</div>}
                <div className="server-health">
                  <span>Sağlık {Math.round(s.health)}%</span>
                  <Meter
                    value={s.health / 100} label="Sağlık" text={`%${Math.round(s.health)}`}
                    tone={s.health <= 0 ? 'danger' : healthPerformance(s.health) < 1 ? 'warn' : 'good'}
                  />
                </div>
                <div className="server-actions">
                  <button type="button" className="btn btn-xs" onClick={() => actions.toggleServer(obj.id, s.id)} disabled={s.health <= 0}>
                    <IconPower /> {s.enabled ? 'Kapat' : 'Aç'}
                  </button>
                  {s.health < 100 && (
                    <button type="button" className="btn btn-xs" onClick={() => actions.repairServer(obj.id, s.id)}>
                      <IconWrench /> Onar {money(cost)}
                    </button>
                  )}
                  {weak.map((part) => (
                    <button key={part} type="button" className="btn btn-xs" onClick={() => actions.replacePart(obj.id, s.id, part)}>
                      <IconWrench /> {PART_LABEL[part]} değiştir {money(replaceCost(s, part))}
                    </button>
                  ))}
                  <button type="button" className="btn btn-xs" onClick={() => actions.removeServer(obj.id, s.id)}>
                    <IconTrash /> {s.health > 0 ? 'Sat' : 'Hurdaya ver'} +{money(serverResaleValue(s))}
                  </button>
                  {s.spec.build && (
                    <button type="button" className="btn btn-xs" data-inspect={s.id} title="Kasayı 3D olarak aç; parçalarına bak, kopyasını şablon olarak kaydet." onClick={() => actions.inspectServer(obj.id, s.id)}>
                      Kasayı incele
                    </button>
                  )}
                  <button type="button" className="btn btn-xs" data-memento={s.id} title="Sunucuyu söker ve şirketin hatıra rafına koyar; satış geliri alınmaz." onClick={() => actions.keepMemento(obj.id, s.id)}>
                    Hatıra olarak sakla
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <h3 className="sub">Ağ kablosu</h3>
      <div className="field">
        <label htmlFor="uplink">Bu rafın bağlandığı anahtar</label>
        <select id="uplink" data-uplink value={obj.uplink ?? ''} onChange={(e) => actions.setRackUplink(obj.id, e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">Otomatik (en yakın boş anahtar)</option>
          {snap.net.switches.map((sw) => {
            const swObj = state.objects.find((o) => o.id === sw.id);
            return <option key={sw.id} value={sw.id}>{swObj ? objectLabel(swObj) : 'Anahtar'} · {sw.used}/{sw.ports} giriş dolu</option>;
          })}
        </select>
      </div>
      <p className="note">Şu an: {(() => { const link = snap.net.links[obj.id]; const swObj = link ? state.objects.find((o) => o.id === link) : undefined; return swObj ? `${objectLabel(swObj)} anahtarına bağlı` : link === 0 ? 'yerleşik hatta bağlı' : 'bağlı değil'; })()}. Kablo tavandan çekilir ve sahnede görünür.</p>
      {state.staff.includes('teknisyen') && (
        <button type="button" className={`btn btn-block${state.techRackId === obj.id ? ' is-on' : ''}`} data-assign-tech aria-pressed={state.techRackId === obj.id} onClick={() => actions.assignTechnician(state.techRackId === obj.id ? null : obj.id)}>
          <IconWrench /> {state.techRackId === obj.id ? 'Bakım teknisyeni bu rafta — atamayı kaldır' : 'Bakım teknisyenini bu rafa ata'}
        </button>
      )}

      <h3 className="sub">Sunucu ekle</h3>
      {info && !info.connected && (
        <p className="callout tone-warn"><IconWarn /><span>Bu raf ağa bağlı değil; sunucuları iş alamaz. Bir ağ anahtarı yerleştir.</span></p>
      )}
      <ServerPicker state={state} rackId={obj.id} actions={actions} />
      {slots - used === 0 && <p className="note">Raf dolu. Yeni sunucu için bir sunucu sök ya da başka bir raf yerleştir.</p>}
    </>
  );
}

function CoolerDetail({ snap, obj, actions }: { snap: Snapshot; obj: PlacedObject; actions: UiActions }): ReactElement {
  const def: ObjectDef = OBJECTS[obj.type];
  const effective = obj.enabled ? (def.coolingKw ?? 0) * snap.power.factor : 0;
  return (
    <>
      <dl className="rows">
        <Row label="Durum" tone={obj.enabled ? 'good' : 'neutral'}>{obj.enabled ? 'Açık' : 'Kapalı'}</Row>
        <Row label="Soğutma gücü">{kw(effective)} / {kw(def.coolingKw ?? 0)}</Row>
        <Row label="Etki mesafesi">{def.radius} kare</Row>
        <Row label="Elektrik tüketimi">{kw(obj.enabled ? (def.powerKw ?? 0) : 0)}</Row>
        <Row label="Günlük bakım">{money(def.maintenance)}</Row>
      </dl>
      <p className="note">
        Mavi halka etki alanını gösterir. Etki, soğutucuya yaklaştıkça artar. Güç yetersizse soğutma gücü de aynı oranda düşer.
      </p>
      <div className="server-actions">
        <button type="button" className="btn" onClick={() => actions.toggleObject(obj.id)}>
          <IconPower /> {obj.enabled ? 'Kapat' : 'Aç'}
        </button>
      </div>
    </>
  );
}

function PduDetail({ state, snap, obj }: { state: GameState; snap: Snapshot; obj: PlacedObject }): ReactElement {
  const def: ObjectDef = OBJECTS[obj.type];
  const capacity = powerCapacityKw(state.objects);
  return (
    <>
      <dl className="rows">
        <Row label="Sağladığı kapasite">+{kw(def.capacityKw ?? 0)}</Row>
        <Row label="Tesis kapasitesi">{kw(capacity)}</Row>
        <Row label="Şu anki talep" tone={snap.power.factor < 1 ? 'danger' : undefined}>{kw(snap.power.demandKw)}</Row>
        <Row label="Günlük bakım">{money(def.maintenance)}</Row>
      </dl>
      <Meter
        value={capacity > 0 ? snap.power.demandKw / capacity : 0} label="Güç kullanımı"
        tone={snap.power.factor < 1 ? 'danger' : snap.power.demandKw > capacity * 0.85 ? 'warn' : 'good'}
        text={`${kw(snap.power.demandKw)} / ${kw(capacity)}`}
      />
      <p className="note">
        Bina hattı {kw(CONFIG.power.baseCapacityKw)} sağlar; her güç ünitesi bunun üstüne eklenir. Ünitenin konumu önemli değildir.
      </p>
    </>
  );
}

function Summary({ state, snap, actions }: { state: GameState; snap: Snapshot; actions: UiActions }): ReactElement {
  const empty = state.objects.length === 0;
  const stage = currentStage(state);
  const goal = stage ?? CAREER_STAGES.at(-1)!;
  const goalItems = requirementItems(goal, state, snap.nominal);
  const scenario = state.scenario?.result === 'suruyor' ? findScenario(state.scenario.id) : undefined;
  return (
    <>
      {empty ? (
        <p className="empty">
          Oda boş. Soldan bir <strong>raf</strong> seç ve zemindeki yeşil kareye tıklayarak yerleştir. Yerleştirdiğin nesneye tıklarsan ayrıntıları burada açılır.
        </p>
      ) : (
        <p className="empty">Ayrıntılarını görmek için odadaki bir nesneye tıkla.</p>
      )}

      <h3 className="sub">Kapasite</h3>
      <div className="cap-list">
        {RESOURCE_KEYS.map((key) => {
          const have = snap.effective[key];
          const need = snap.demand[key];
          const ratio = have > 0 ? need / have : need > 0 ? 2 : 0;
          const tone: Tone = ratio > 1.001 ? 'danger' : ratio > 0.9 ? 'warn' : 'accent';
          return (
            <div key={key} className="cap">
              <div className="cap-head">
                <span>{RESOURCE_LABEL[key]}</span>
                <span className="cap-num">{num(need, 1)} / {num(have, 1)} {RESOURCE_UNIT[key]}</span>
              </div>
              <Meter value={ratio} tone={tone} label={RESOURCE_LABEL[key]} text={`${num(need, 1)} istenen, ${num(have, 1)} mevcut`} />
            </div>
          );
        })}
      </div>
      <p className="note">İstenen / çalışan kapasite. Çubuk dolarsa o kaynak dar boğazdır.</p>

      <h3 className="sub">Altyapı</h3>
      <dl className="rows">
        <Row label="Sunucular">{snap.runningServers} çalışıyor / {snap.serverCount}{snap.failedServers > 0 ? ` · ${snap.failedServers} arızalı` : ''}</Row>
        <Row label="Isı / soğutma" tone={snap.heatKw > snap.coolingKw + CONFIG.thermal.passiveKw ? 'warn' : undefined}>
          {kw(snap.heatKw)} / {kw(snap.coolingKw)}
        </Row>
        <Row label="Güç" tone={snap.power.factor < 1 ? 'danger' : undefined}>{kw(snap.power.demandKw)} / {kw(snap.power.capacityKw)}</Row>
        <Row label="Aktif sözleşme">{state.contracts.length}</Row>
        <Row label="Bölge sırası">{playerRank(state, snap.nominal)} / {state.rivals.companies.length + 1}</Row>
      </dl>

      <h3 className="sub" data-goal-stage={state.stage}>{stage ? `Hedef ${state.stage + 1}/${CAREER_STAGES.length}: ${stage.title}` : 'Hedefler tamamlandı'}</h3>
      <div className="cap-list">
        {goalItems.map((item) => (
          <div className="cap" key={item.key} data-goal-item={item.key}>
            <div className="cap-head"><span>{item.label}</span><span className="cap-num">{item.have} / {item.need}</span></div>
            <Meter value={item.ratio} tone={item.ok ? 'good' : 'accent'} label={`${item.label} hedefi`} text={`${item.have} / ${item.need}`} />
          </div>
        ))}
        {scenario && (
          <p className="plan-meta" data-scenario-line>Senaryo: {scenario.title} · kalan {scenarioDaysLeft(state)} gün</p>
        )}
        <button type="button" className="btn btn-xs" data-open="progress" onClick={() => actions.open('progress')}>
          Hedefler ve başarımlar ({state.achievements.length}/{ACHIEVEMENTS.length})
        </button>
      </div>
      {state.contracts.length === 0 && !empty && (
        <button type="button" className="btn btn-primary btn-block" onClick={() => actions.open('contracts')}>Sözleşme tekliflerine bak</button>
      )}
    </>
  );
}

function SwitchDetail({ snap, obj, actions }: { snap: Snapshot; obj: PlacedObject; actions: UiActions }): ReactElement {
  const def: ObjectDef = OBJECTS[obj.type];
  const use = snap.net.switches.find((x) => x.id === obj.id);
  return (
    <>
      <dl className="rows">
        <Row label="Durum" tone={obj.enabled ? 'good' : 'neutral'}>{obj.enabled ? 'Açık' : 'Kapalı'}</Row>
        <Row label="Bağlı raf">{use?.used ?? 0} / {def.ports}</Row>
        <Row label="Hız">{num(def.mbps ?? 0)} Mbps</Row>
        <Row label="Elektrik tüketimi">{kw(obj.enabled ? (def.powerKw ?? 0) : 0)}</Row>
        <Row label="Günlük bakım">{money(def.maintenance)}</Row>
      </dl>
      <Meter value={(use?.used ?? 0) / Math.max(1, def.ports ?? 1)} label="Giriş kullanımı" text={`${use?.used ?? 0} / ${def.ports} giriş dolu`} />
      <div className="detail-actions">
        <button type="button" className="btn" onClick={() => actions.toggleObject(obj.id)}><IconPower /> {obj.enabled ? 'Kapat' : 'Aç'}</button>
        <button type="button" className="btn" onClick={() => actions.open('network')}>Ağ penceresini aç</button>
      </div>
      <p className="note">Raflar en yakın boş girişe kendiliğinden bağlanır. Bu anahtarı kaldırırsan ona bağlı raflar başka anahtara geçer; yer yoksa bağlantısız kalır.</p>
    </>
  );
}

function BackupDetail({ state, snap, obj }: { state: GameState; snap: Snapshot; obj: PlacedObject }): ReactElement {
  const def: ObjectDef = OBJECTS[obj.type];
  const p = snap.power;
  const isUps = def.kind === 'ups';
  return (
    <>
      <dl className="rows">
        <Row label="Şebeke" tone={p.outage ? 'danger' : 'good'}>{p.outage ? 'Kesik' : 'Var'}</Row>
        <Row label="Yedek güç">{num(def.backupKw ?? 0)} kW</Row>
        {isUps ? <Row label="Şarj" tone={state.power.upsCharge < 0.25 ? 'warn' : 'neutral'}>{percent(state.power.upsCharge)}</Row> : <Row label="Durum" tone={p.generatorRunning ? 'good' : 'neutral'}>{p.generatorRunning ? 'Çalışıyor' : p.outage ? 'Devreye giriyor' : 'Beklemede'}</Row>}
        {isUps ? <Row label="Tam yükte süre">{def.backupMinutes} dk</Row> : <Row label="Devreye girme">{def.startDelayMinutes} dk</Row>}
        {!isUps && <Row label="Yakıt gideri">{money(def.fuelPerHour ?? 0)} / saat (çalışırken)</Row>}
        <Row label="Günlük bakım">{money(def.maintenance)}</Row>
      </dl>
      {isUps && <Meter value={state.power.upsCharge} tone={state.power.upsCharge < 0.25 ? 'warn' : 'good'} label="UPS şarjı" text={percent(state.power.upsCharge)} />}
      <p className="note">
        {isUps
          ? 'Kesinti anında yükü hemen devralır. Şarjı bitince tesis durur; uzun kesintiler için jeneratör gerekir.'
          : 'Kesinti başladıktan sonra devreye girmesi zaman alır. Aradaki boşluğu UPS kapatır; UPS yoksa o süre boyunca hizmet durur.'}
        {' '}Yedek gücün toplamı tesisin o anki tüketimini karşılamıyorsa sunucular kısılır.
      </p>
    </>
  );
}

interface Props {
  state: GameState;
  snap: Snapshot;
  selected: PlacedObject | null;
  actions: UiActions;
}

export function DetailPanel({ state, snap, selected, actions }: Props): ReactElement {
  if (!selected) {
    return (
      <aside className="panel detail" aria-label="Tesis özeti">
        <h2 className="panel-title">Tesis özeti</h2>
        <div className="panel-scroll"><Summary state={state} snap={snap} actions={actions} /></div>
      </aside>
    );
  }
  const def: ObjectDef = OBJECTS[selected.type];
  const resale = objectResaleValue(selected);
  return (
    <aside className="panel detail" aria-label="Seçili nesne">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{objectLabel(selected).replace(def.name, objectDisplayName(selected.type, def.name, state.settings.realNames))}</h2>
          <p className="panel-sub">{objectFacts(def)}{roomAt(selected.x, selected.z) ? ` · ${roomAt(selected.x, selected.z)?.name}` : ''}</p>
        </div>
        <button type="button" className="icon-btn" onClick={() => actions.select(null)} aria-label="Seçimi kaldır">
          <IconClose />
        </button>
      </div>
      <div className="panel-scroll">
        {def.kind === 'rack' && <RackDetail state={state} snap={snap} obj={selected} actions={actions} />}
        {def.kind === 'cooler' && <CoolerDetail snap={snap} obj={selected} actions={actions} />}
        {def.kind === 'pdu' && <PduDetail state={state} snap={snap} obj={selected} />}
        {def.kind === 'switch' && <SwitchDetail snap={snap} obj={selected} actions={actions} />}
        {(def.kind === 'ups' || def.kind === 'generator') && <BackupDetail state={state} snap={snap} obj={selected} />}
        {def.kind === 'desk' && <p className="note">Bir çalışan için çalışma yeri. Ekipte {state.staff.length} kişi, tesiste {state.objects.filter((o) => o.type === 'desk').length} masa var. Çalışanları Tesis yönetimi penceresinden (T) işe alırsın.</p>}
        {def.kind === 'decor' && <p className="note">Dekoratif kablo kanalı. Oynanışı etkilemez; düzenini güzelleştirir.</p>}
        {(def.kind === 'suppression' || def.kind === 'pump' || def.kind === 'camera' || def.kind === 'firewall') && (
          <p className="note" data-security-note>{def.desc} Hangi odanın neye karşı korunduğunu Tesis yönetimi penceresindeki (T) Güvenlik tablosunda görürsün.</p>
        )}
        {snap.offlineIds.includes(selected.id) && (
          <p className="callout tone-danger" data-offline><IconWarn /><span>Bu cihaz felaket yüzünden şu an devre dışı; felaket bitince yeniden çalışır.</span></p>
        )}
        <div className="panel-foot">
          <button type="button" className="btn btn-block" onClick={() => actions.startMove(selected.id)} data-move title="Nesneyi içindekilerle birlikte başka bir kareye taşır. Ücretsizdir.">
            <IconRotate /> Taşı
          </button>
          <button type="button" className="btn btn-danger-ghost btn-block" onClick={() => actions.requestRemove(selected.id)} data-remove>
            <IconTrash /> Kaldır ve sat (+{money(resale)})
          </button>
        </div>
      </div>
    </aside>
  );
}
