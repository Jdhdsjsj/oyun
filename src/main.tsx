import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readPrefs } from './game/storage';
import './styles.css';

// Tema ilk çizimden önce uygulanır: açılışta başka renkte bir an görünmez.
const startTheme = readPrefs().theme;
if (startTheme !== 'gece') document.documentElement.dataset.theme = startTheme;

const host = document.getElementById('root');
if (host) {
  // Yayınlanmış sürümde sayfa yeni sürümle yenilenirse, önceki oyun durumu `claude.hot` üzerinden geri gelir.
  const hot = (window as unknown as { claude?: { hot?: { ready?: (fn: () => void) => void } } }).claude?.hot;
  const start = (): void => createRoot(host).render(<App />);
  if (hot?.ready) hot.ready(start);
  else start();
}
