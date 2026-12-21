import type { ReactElement, ReactNode } from 'react';
import { CONFIG } from '../sim/config';
import { RESOURCE_LABEL } from '../sim/capacity';
import type { Snapshot } from '../sim/engine';
import { kw, money, percent, signedMoney, temp } from '../sim/format';
import { tempBand, TEMP_BAND_LABEL } from '../sim/thermal';
import type { GameState } from '../sim/types';
import { Meter, type Tone } from './common';
import { IconBolt, IconChart, IconCoin, IconContract, IconGauge, IconHeat, IconMenu, IconSmile, IconTrend, IconWarn } from './icons';
import { duration, num } from '../sim/format';
import { IconGrid as IconGridNet } from './icons';
import type { UiActions } from './types';
import { reputationTier } from '../sim/customers';

interface StatProps {
  icon: ReactNode;
  label: string;
  value: string;
  tone: Tone;
  /** Renge ek olarak durumu sözle de bildirir. */
  status?: string;
  meter?: { value: number; text: string };
  tip: ReactNode;
  onClick?: () => void;
  id: string;
}

function Stat({ icon, label, value, tone, status, meter, tip, onClick, id }: StatProps): ReactElement {
  const alert = tone === 'danger' || tone === 'warn';
  return (
    <button type="button" className={`stat tone-${tone}`} onClick={onClick} aria-describedby={`${id}-tip`} data-stat={id}>
      <span className="stat-icon">{alert ? <IconWarn /> : icon}</span>
      <span className="stat-text">
        <span className="stat-label">{label}</span>
        <span className="stat-value">{value}</span>
        {status && <span className="stat-status">{status}</span>}
      </span>
      {meter && <Meter value={meter.value} tone={tone === 'neutral' ? 'accent' : tone} label={label} text={meter.text} />}
      <span className="stat-tip" role="tooltip" id={`${id}-tip`}>{tip}</span>
    </button>
  );
}

interface Props {
  state: GameState;
  snap: Snapshot;
  actions: UiActions;
}

export function TopBar({ state, snap, actions }: Props): ReactElement {
  const hasRacks = snap.hottestRackId !== null;
  const shownTemp = hasRacks ? snap.maxRackTemp : snap.roomTemp;
  const band = tempBand(shownTemp);
  const tempTone: Tone = band === 'critical' ? 'danger' : band === 'hot' ? 'warn' : band === 'warm' ? 'neutral' : 'good';

  const hasDemand = snap.demand.cpu + snap.demand.gpu + snap.demand.ram + snap.demand.storage + snap.demand.net > 0;
  const loadTone: Tone = !hasDemand ? 'neutral' : snap.pressure > 1.001 ? 'danger' : snap.pressure > 0.9 ? 'warn' : 'good';
  const loadStatus = !hasDemand ? 'Müşteri yok' : snap.pressure > 1.001 ? `Aşırı yük: hizmet ${percent(snap.service)}` : snap.pressure > 0.9 ? 'Sınıra yakın' : 'Karşılanıyor';

  const powerRatio = snap.power.capacityKw > 0 ? snap.power.demandKw / snap.power.capacityKw : 0;
  const powerTone: Tone = powerRatio > 1.001 ? 'danger' : powerRatio > 0.85 ? 'warn' : 'good';
  const netRatio = snap.net.capacityMbps > 0 ? snap.demand.net / snap.net.capacityMbps : snap.demand.net > 0 ? 2 : 0;
  const netTone2: Tone = snap.netProblem ? 'warn' : netRatio > 1.001 ? 'danger' : netRatio > 0.85 ? 'warn' : 'good';
  const netStatus2 = snap.net.capacityMbps <= 0 ? 'Bağlantı yok' : netRatio > 1.001 ? 'Yetersiz' : snap.net.unconnected.length > 0 ? `${snap.net.unconnected.length} raf bağlı değil` : netRatio > 0.85 ? 'Sınıra yakın' : 'Yeterli';
  const gpuRatio = snap.effective.gpu > 0 ? snap.demand.gpu / snap.effective.gpu : snap.demand.gpu > 0 ? 2 : 0;
  const powerStatus = snap.power.outage
    ? (snap.power.factor >= 0.999 ? (snap.power.generatorRunning ? 'Kesinti: jeneratörde' : 'Kesinti: UPS\'te') : snap.power.factor > 0 ? `Kesinti: ${percent(snap.power.factor)} güç` : 'Kesinti: güç yok')
    : powerRatio > 1.001 ? `Yetersiz: cihazlar ${percent(snap.power.factor)} güçte` : powerRatio > 0.85 ? 'Sınıra yakın' : 'Yeterli';

  // Eksi net her zaman alarm değildir: kasanın kaç gün dayanacağına göre ton seçilir.
  const runway = snap.dailyNet < 0 ? Math.max(0, state.money) / -snap.dailyNet : Infinity;
  const netTone: Tone =
    snap.dailyNet > 0 ? 'good' : snap.dailyNet === 0 ? 'neutral' : runway < 4 ? 'danger' : state.objects.length === 0 ? 'neutral' : 'warn';
  const netStatus = snap.dailyNet < 0 ? `Kasa ${Math.floor(runway)} gün yeter` : undefined;
  const moneyTone: Tone = state.money < 0 ? 'danger' : state.money < 500 ? 'warn' : 'neutral';
  const repTone: Tone = state.reputation < 40 ? 'danger' : state.reputation < 60 ? 'warn' : state.reputation >= CONFIG.goals.reputation ? 'good' : 'neutral';

  return (
    <header className="topbar">
      <div className="brand" aria-label="SERVERCORE — Veri Merkezi Simülatörü">
        <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
        <span className="brand-text">
          <strong>SERVERCORE</strong>
          <small>Veri merkezi simülatörü</small>
        </span>
      </div>

      <div className="stats" role="group" aria-label="Tesis durumu">
        <Stat
          id="money" icon={<IconCoin />} label="Kasa" value={money(state.money)} tone={moneyTone}
          status={state.money < 0 ? 'Ekside: gün sonunda iflas' : undefined}
          onClick={() => actions.open('finance')}
          tip={<>Kasandaki para. Gün bittiğinde ekside kalırsa tesis iflas eder. Ayrıntı için tıkla.</>}
        />
        <Stat
          id="net" icon={<IconTrend />} label="Günlük net" value={`${signedMoney(snap.dailyNet)}/gün`} tone={netTone} status={netStatus}
          onClick={() => actions.open('finance')}
          tip={
            <>
              Şu anki hızla bir günde kazanacağın tahmini tutar.
              <span className="tip-lines">
                <span>Gelir {signedMoney(snap.dailyIncome)}</span>
                <span>Elektrik {signedMoney(-snap.dailyElectricity)}</span>
                <span>Bakım {signedMoney(-snap.dailyMaintenance)}</span>
                <span>Sabit gider {signedMoney(-snap.dailyFacility)}</span>
                <span>İnternet {signedMoney(-snap.dailyInternet)}</span>
                {snap.dailyWages > 0 && <span>Maaşlar {signedMoney(-snap.dailyWages)}</span>}
              </span>
            </>
          }
        />
        <Stat
          id="load" icon={<IconGauge />} label="Kullanıcı yükü" value={hasDemand ? percent(Math.min(snap.pressure, 9.99)) : '—'}
          tone={loadTone} status={loadStatus}
          meter={{ value: snap.pressure, text: loadStatus }}
          onClick={() => actions.open('contracts')}
          tip={
            <>
              Müşterilerin istediği kapasitenin, çalışan kapasitene oranı. %100'ü geçerse hizmet eksik kalır:
              gelir aynı oranda düşer, memnuniyet azalır.
              {snap.bottleneck && <span className="tip-lines"><span>En dar kaynak: {RESOURCE_LABEL[snap.bottleneck]}</span></span>}
            </>
          }
        />
        <Stat
          id="power" icon={<IconBolt />} label="Enerji" value={`${snap.power.demandKw.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${kw(snap.power.capacityKw)}`}
          tone={powerTone} status={powerStatus}
          meter={{ value: powerRatio, text: powerStatus }}
          tip={
            <>
              Çekilen güç / güç kapasitesi. Talep kapasiteyi aşarsa voltaj düşer: sunucular yavaşlar, soğutucular daha az soğutur.
              Çözüm: güç ünitesi ekle ya da bazı cihazları kapat.
              <span className="tip-lines">
                <span>Sunucular {kw(snap.power.serversKw)}</span>
                <span>Soğutma {kw(snap.power.coolingKw)}</span>
                <span>Ağ {kw(snap.power.networkKw)}</span>
                {snap.power.upsCapacityKw > 0 && <span>UPS şarjı {percent(state.power.upsCharge)}</span>}
                {state.power.nextOutage - state.minute <= CONFIG.outage.warningMinutes && !snap.power.outage && <span>Duyurulan kesinti: {duration(Math.max(0, state.power.nextOutage - state.minute))} sonra</span>}
              </span>
            </>
          }
        />
        <Stat
          id="netcap" icon={<IconGridNet />} label="Ağ (Mbps)" value={`${num(snap.demand.net)} / ${num(snap.net.capacityMbps)}`}
          tone={netTone2} status={netStatus2}
          meter={{ value: netRatio, text: netStatus2 }}
          onClick={() => actions.open('network')}
          tip={
            <>
              Sözleşmelerin istediği hız / sunabildiğin hız. Hız, internet tarifesi ile anahtarların hızından küçük olanıdır.
            </>
          }
        />
        <Stat
          id="gpu" icon={<IconGauge />} label="GPU (birim)" value={snap.effective.gpu + snap.demand.gpu > 0 ? `${num(snap.demand.gpu)} / ${num(snap.effective.gpu)}` : '—'}
          tone={snap.demand.gpu <= 0 ? 'neutral' : gpuRatio > 1.001 ? 'danger' : gpuRatio > 0.9 ? 'warn' : 'good'}
          status={snap.effective.gpu + snap.demand.gpu <= 0 ? 'GPU yok' : snap.demand.gpu <= 0 ? 'Boşta' : gpuRatio > 1.001 ? 'Yetersiz' : gpuRatio > 0.9 ? 'Sınıra yakın' : 'Yeterli'}
          meter={{ value: gpuRatio, text: 'GPU kullanımı' }}
          onClick={() => actions.open('contracts')}
          tip={<>Yapay zekâ ve video işlerinin istediği GPU / çalışan GPU kapasiten. GPU, ekran kartı takılı sunuculardan gelir.</>}
        />
        <Stat
          id="temp" icon={<IconHeat />} label={hasRacks ? 'En sıcak raf' : 'Oda sıcaklığı'} value={temp(shownTemp)} tone={tempTone}
          status={TEMP_BAND_LABEL[band]}
          meter={{ value: (shownTemp - 16) / 30, text: TEMP_BAND_LABEL[band] }}
          onClick={() => { if (snap.hottestRackId !== null) actions.select(snap.hottestRackId); }}
          tip={
            <>
              {CONFIG.thermal.throttleStart}°C üstünde sunucular yavaşlar, {CONFIG.thermal.damageStart}°C üstünde yıpranır.
              Soğutucuyu sıcak rafın yakınına koy; toplam soğutma gücü de toplam ısıya yetmeli.
              <span className="tip-lines">
                <span>Toplam ısı {kw(snap.heatKw)}</span>
                <span>Soğutma gücü {kw(snap.coolingKw)}</span>
              </span>
            </>
          }
        />
        <Stat
          id="rep" icon={<IconSmile />} label="Memnuniyet" value={percent(state.reputation / 100)} tone={repTone} status={reputationTier(state.reputation).label}
          meter={{ value: state.reputation / 100, text: percent(state.reputation / 100) }}
          onClick={() => actions.open('contracts')}
          tip={
            <>
              Müşterilerin sana duyduğu güven. Tam hizmet verdikçe yükselir, hizmet aksadıkça ve müşteri ayrıldıkça düşer.
              Yüksek memnuniyet daha büyük ve daha kârlı teklifler getirir. Hedef: %{CONFIG.goals.reputation}.
              <span className="tip-lines"><span>İtibar kademesi: {reputationTier(state.reputation).label}</span><span>{reputationTier(state.reputation).hint}</span></span>
            </>
          }
        />
      </div>

      <nav className="topnav" aria-label="Ekranlar">
        <button type="button" className="btn btn-nav" onClick={() => actions.open('contracts')}>
          <IconContract /><span>Sözleşmeler</span>
          {state.offers.length > 0 && <span className="badge" aria-label={`${state.offers.length} teklif`}>{state.offers.length}</span>}
        </button>
        <button type="button" className="btn btn-nav" onClick={() => actions.open('finance')}>
          <IconChart /><span>Finans</span>
        </button>
        <button type="button" className="btn btn-nav" onClick={() => actions.open('menu')} aria-label="Menü: kaydet, yükle, ayarlar">
          <IconMenu /><span>Menü</span>
        </button>
      </nav>
    </header>
  );
}
