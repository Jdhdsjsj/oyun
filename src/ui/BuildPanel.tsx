import type { ReactElement, ReactNode } from 'react';
import { OBJECTS, type ObjectDef, type ObjectTypeId, roomsFor, ROOMS } from '../sim/config';
import { ServerPicker } from './Servers';
import { objectDisplayName } from '../sim/catalog';
import { money, num } from '../sim/format';
import { canAfford } from '../sim/num';
import type { GameState } from '../sim/types';
import { Key } from './common';
import { IconBolt, IconCable, IconCamera, IconDrop, IconFan, IconFlame, IconGrid, IconHeat, IconRack, IconServer, IconShield, IconSnow } from './icons';
import type { Placement, UiActions } from './types';

const GROUPS: { title: string; hint: string; items: ObjectTypeId[] }[] = [
  { title: 'Raflar', hint: 'Sunucuların takıldığı kabinler.', items: ['rack_s', 'rack_l'] },
  { title: 'Soğutma', hint: 'Sıcak rafların yakınına koy.', items: ['cool_s', 'cool_l'] },
  { title: 'Ağ', hint: 'Raflar anahtara bağlanmadan iş alamaz. İnternet tarifesini Ağ penceresinden seç.', items: ['sw_s', 'sw_l'] },
  { title: 'Güç', hint: 'Güç üniteleri kapasiteyi artırır; UPS ve jeneratör kesintide tesisi ayakta tutar.', items: ['pdu_s', 'pdu_l', 'ups', 'gen'] },
  { title: 'Güvenlik', hint: 'Felaketlere karşı önlem: söndürme ve pompa bulunduğu odayı korur; kamera ve güvenlik görevlisi hırsızlığı, güvenlik duvarı saldırıyı önler.', items: ['fire_sup', 'pump', 'camera', 'firewall'] },
  { title: 'Operasyon', hint: 'Her çalışana bir masa gerekir. Çalışanları Tesis yönetiminden (T) işe alırsın.', items: ['desk'] },
  { title: 'Dekor', hint: 'Yalnızca görünüm.', items: ['cable'] },
];

function objectIcon(type: ObjectTypeId): ReactNode {
  const kind = OBJECTS[type].kind;
  if (kind === 'rack') return <IconRack />;
  if (kind === 'cooler') return type === 'cool_l' ? <IconSnow /> : <IconFan />;
  if (kind === 'pdu' || kind === 'ups' || kind === 'generator') return <IconBolt />;
  if (kind === 'switch') return <IconGrid />;
  if (kind === 'desk') return <IconServer />;
  if (kind === 'suppression') return <IconFlame />;
  if (kind === 'pump') return <IconDrop />;
  if (kind === 'camera') return <IconCamera />;
  if (kind === 'firewall') return <IconShield />;
  return <IconCable />;
}

/** Nesnenin oyuna etkisini tek satırda anlatır. */
export function objectFacts(def: ObjectDef): string {
  if (def.kind === 'rack') return `${def.slots} yuva`;
  if (def.kind === 'cooler') return `${num(def.coolingKw ?? 0)} kW soğutma · ${def.radius} kare menzil · ${num(def.powerKw ?? 0, 1)} kW çeker`;
  if (def.kind === 'pdu') return `+${num(def.capacityKw ?? 0)} kW güç kapasitesi`;
  if (def.kind === 'switch') return `${def.ports} raf girişi · ${num(def.mbps ?? 0)} Mbps`;
  if (def.kind === 'ups') return `Kesintide ${num(def.backupKw ?? 0)} kW · ${def.backupMinutes} dk`;
  if (def.kind === 'desk') return 'Bir çalışan için yer';
  if (def.kind === 'generator') return `Kesintide ${num(def.backupKw ?? 0)} kW · ${def.startDelayMinutes} dk gecikme`;
  if (def.kind === 'suppression') return 'Odasındaki yangını söndürür';
  if (def.kind === 'pump') return 'Odasındaki su baskınını boşaltır';
  if (def.kind === 'camera') return 'Odasını izler: hırsızlığa karşı';
  if (def.kind === 'firewall') return `${num(def.scrubMbps ?? 0)} Mbps saldırı trafiğini süzer`;
  return 'Oynanışı etkilemez';
}

interface Props {
  state: GameState;
  placement: Placement | null;
  selectedRackId: number | null;
  grid: boolean;
  heat: boolean;
  walking: boolean;
  actions: UiActions;
}

export function BuildPanel({ state, placement, selectedRackId, grid, heat, walking, actions }: Props): ReactElement {
  return (
    <aside className="panel build" aria-label="Satın alma">
      <h2 className="panel-title">Satın al</h2>
      <div className="panel-scroll">
        {GROUPS.map((group) => (
          <section key={group.title} className="build-group" aria-label={group.title}>
            <h3>{group.title}</h3>
            <p className="group-hint">{group.hint}</p>
            {group.items.map((type) => {
              const def: ObjectDef = OBJECTS[type];
              const active = placement?.type === type;
              const affordable = canAfford(state.money, def.price);
              const missing = Math.max(0, def.price - state.money);
              return (
                <button
                  key={type} type="button" className={`buy${active ? ' is-active' : ''}`} aria-pressed={active}
                  aria-disabled={!affordable} data-buy={type}
                  onClick={() => (active ? actions.cancelPlacement() : actions.startPlacement(type))}
                  title={affordable ? def.desc : `${def.desc} ${money(missing)} eksik.`}
                >
                  <span className="buy-icon">{objectIcon(type)}</span>
                  <span className="buy-main">
                    <span className="buy-name">{objectDisplayName(type, def.name, state.settings.realNames)}</span>
                    <span className="buy-facts">{objectFacts(def)}</span>
                    <span className="buy-meta">
                      {def.w}×{def.d} kare{def.kind !== 'decor' ? ` · ${roomsFor(def.kind).length >= ROOMS.length ? 'her oda' : roomsFor(def.kind).map((r) => r.name).join(', ')}` : ''}
                      {!affordable && <span className="buy-missing"> · {money(missing)} eksik</span>}
                    </span>
                  </span>
                  <span className="buy-price">{money(def.price)}</span>
                </button>
              );
            })}
          </section>
        ))}

        <section className="build-group" aria-label="Sunucular">
          <h3>Sunucular</h3>
          <p className="group-hint">
            {selectedRackId === null ? 'Sunucu takmak için önce odadaki bir rafa tıkla.' : 'Seçili rafa takılır.'}
          </p>
          <ServerPicker state={state} rackId={selectedRackId} actions={actions} compact />
        </section>

        <section className="build-group" aria-label="Görünüm">
          <h3>Görünüm</h3>
          <div className="toggles">
            <button type="button" className={`toggle${grid ? ' is-on' : ''}`} aria-pressed={grid} onClick={actions.toggleGrid} data-toggle="grid">
              <IconGrid /><span>Izgara</span><Key>G</Key>
            </button>
            <button type="button" className={`toggle${heat ? ' is-on' : ''}`} aria-pressed={heat} onClick={actions.toggleHeat} data-toggle="heat">
              <IconHeat /><span>Isı haritası</span><Key>H</Key>
            </button>
            <button type="button" className="toggle" onClick={actions.resetCamera}>
              <IconCamera /><span>Kamerayı sıfırla</span>
            </button>
            <button type="button" className={`toggle${walking ? ' is-on' : ''}`} aria-pressed={walking} onClick={actions.toggleWalk} data-toggle="walk">
              <IconCamera /><span>{walking ? 'Yönetim kamerasına dön' : 'Tesiste yürü'}</span><Key>V</Key>
            </button>
          </div>
          <p className="group-hint camera-hint">
            {walking ? 'Yürüyüş: W A S D ile yürü, Q E ya da sol sürükle ile bak, Shift ile hızlan.' : 'Fare: sol sürükle döndür, sağ sürükle kaydır, tekerlek yakınlaştır.'}
          </p>
        </section>
      </div>
    </aside>
  );
}
