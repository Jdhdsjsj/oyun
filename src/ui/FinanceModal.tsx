import type { ReactElement } from 'react';
import { CONFIG } from '../sim/config';
import { ledgerCashChange, ledgerOperatingNet, type Snapshot } from '../sim/engine';
import { money, num, percent, signedMoney, temp } from '../sim/format';
import type { DayLedger, DayReport, GameState } from '../sim/types';
import { Modal } from './common';

interface Line {
  label: string;
  value: number;
  hint?: string;
}

function ledgerLines(l: DayLedger): { income: Line[]; expense: Line[]; capital: Line[] } {
  return {
    income: [
      { label: 'Sözleşme geliri', value: l.income, hint: 'Aktif sözleşmelerin günlük bedeli × hizmet oranı' },
      { label: 'Memnuniyet primi', value: l.bonuses, hint: 'Yüksek memnuniyetle biten sözleşmeler' },
    ],
    expense: [
      { label: 'Elektrik — sunucular', value: -l.electricityServers, hint: `${num(CONFIG.economy.electricityPrice, 2)} ₺/kWh` },
      { label: 'Elektrik — soğutma', value: -l.electricityCooling },
      { label: 'Bakım', value: -l.maintenance, hint: 'Raf, soğutucu, güç ünitesi ve sunucu bakımı' },
      { label: 'Sabit gider', value: -l.facility, hint: 'Kira, güvenlik' },
      { label: 'İnternet', value: -(l.internet ?? 0), hint: 'Tarife ücreti' },
      { label: 'Maaşlar', value: -(l.wages ?? 0), hint: 'Çalışanlar' },
      { label: 'Jeneratör yakıtı', value: -(l.fuel ?? 0) },
      { label: 'Onarım', value: -l.repairs },
      { label: 'Cezalar', value: -l.penalties, hint: 'Ayrılan müşterilere ödenen' },
      { label: 'Aracı ücreti', value: -l.fees, hint: 'Teklif yenileme' },
    ],
    capital: [
      { label: 'Donanım alımı', value: -l.purchases },
      { label: 'Geri satış', value: l.resale },
    ],
  };
}

function Lines({ title, lines, total, totalLabel }: { title: string; lines: Line[]; total: number; totalLabel: string }): ReactElement {
  return (
    <div className="ledger-block">
      <h4>{title}</h4>
      <dl className="ledger">
        {lines.filter((l) => Math.abs(l.value) >= 0.5 || l.label === 'Sözleşme geliri').map((l) => (
          <div key={l.label}>
            <dt>{l.label}{l.hint && <small>{l.hint}</small>}</dt>
            <dd className={l.value < 0 ? 'neg' : l.value > 0 ? 'pos' : ''}>{signedMoney(l.value)}</dd>
          </div>
        ))}
        <div className="ledger-total">
          <dt>{totalLabel}</dt>
          <dd className={total < 0 ? 'neg' : total > 0 ? 'pos' : ''}>{signedMoney(total)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function LedgerView({ ledger }: { ledger: DayLedger }): ReactElement {
  const { income, expense, capital } = ledgerLines(ledger);
  const incomeTotal = income.reduce((s, l) => s + l.value, 0);
  const expenseTotal = expense.reduce((s, l) => s + l.value, 0);
  return (
    <div className="ledger-grid">
      <Lines title="Gelir" lines={income} total={incomeTotal} totalLabel="Toplam gelir" />
      <Lines title="İşletme gideri" lines={expense} total={expenseTotal} totalLabel="Toplam gider" />
      <Lines title="Yatırım" lines={capital} total={capital.reduce((s, l) => s + l.value, 0)} totalLabel="Yatırım neti" />
      <div className="ledger-sum">
        <div><span>İşletme neti</span><strong className={ledgerOperatingNet(ledger) < 0 ? 'neg' : 'pos'}>{signedMoney(ledgerOperatingNet(ledger))}</strong></div>
        <div><span>Kasadaki değişim</span><strong className={ledgerCashChange(ledger) < 0 ? 'neg' : 'pos'}>{signedMoney(ledgerCashChange(ledger))}</strong></div>
      </div>
    </div>
  );
}

interface Props {
  state: GameState;
  snap: Snapshot;
  /** Açılışta gösterilecek gün raporu (gün sonu kartından gelindiyse). */
  focusDay?: number | null;
  onClose: () => void;
}

export function FinanceModal({ state, snap, focusDay, onClose }: Props): ReactElement {
  const history = state.history.slice().reverse();
  const focused: DayReport | undefined = focusDay ? state.history.find((r) => r.day === focusDay) : undefined;
  return (
    <Modal title="Finans" onClose={onClose} size="lg">
      <section className="finance-now" aria-label="Güncel durum">
        <div className="kpi"><span>Kasa</span><strong className={state.money < 0 ? 'neg' : ''}>{money(state.money)}</strong></div>
        <div className="kpi"><span>Tahmini günlük net</span><strong className={snap.dailyNet < 0 ? 'neg' : 'pos'}>{signedMoney(snap.dailyNet)}</strong></div>
        <div className="kpi"><span>Günlük gelir</span><strong>{money(snap.dailyIncome)}</strong></div>
        <div className="kpi"><span>Günlük gider</span><strong>{money(snap.dailyElectricity + snap.dailyMaintenance + snap.dailyFacility)}</strong></div>
      </section>
      <p className="note">
        Para yalnızca aşağıdaki kalemlerle değişir. Gelir ve işletme giderleri zaman aktıkça adım adım işlenir; alım ve satımlar anında düşer.
        Gün bittiğinde kasa ekside kalırsa tesis iflas eder.
      </p>

      {focused && (
        <section aria-label={`Gün ${focused.day} raporu`}>
          <h3>Gün {focused.day} raporu</h3>
          <LedgerView ledger={focused} />
        </section>
      )}

      <section aria-label="Bugün">
        <h3>Bugün (Gün {state.ledger.day}, devam ediyor)</h3>
        <LedgerView ledger={state.ledger} />
      </section>

      <section aria-label="Geçmiş günler">
        <h3>Geçmiş günler</h3>
        {history.length === 0 ? (
          <p className="empty">İlk gün bitince raporu burada görünür. Zamanı başlatmak için alttaki 1× düğmesini kullan.</p>
        ) : (
          <div className="table-wrap">
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Gün</th><th scope="col">Gelir</th><th scope="col">Elektrik</th><th scope="col">Diğer gider</th>
                  <th scope="col">İşletme neti</th><th scope="col">Yatırım</th><th scope="col">Gün sonu kasa</th>
                  <th scope="col">Hizmet</th><th scope="col">Tepe sıcaklık</th>
                </tr>
              </thead>
              <tbody>
                {history.map((r) => {
                  const other = r.maintenance + r.facility + r.repairs + r.penalties + r.fees + (r.internet ?? 0) + (r.fuel ?? 0) + (r.wages ?? 0);
                  return (
                    <tr key={r.day}>
                      <th scope="row">{r.day}</th>
                      <td>{money(r.income + r.bonuses)}</td>
                      <td>{money(r.electricityServers + r.electricityCooling)}</td>
                      <td>{money(other)}</td>
                      <td className={r.operatingNet < 0 ? 'neg' : 'pos'}>{signedMoney(r.operatingNet)}</td>
                      <td>{signedMoney(r.resale - r.purchases)}</td>
                      <td className={r.endMoney < 0 ? 'neg' : ''}>{money(r.endMoney)}</td>
                      <td className={r.avgService < 0.995 ? 'neg' : ''}>{percent(r.avgService)}</td>
                      <td>{temp(r.maxTemp)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Modal>
  );
}
