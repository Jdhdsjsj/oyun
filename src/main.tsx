import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const host = document.getElementById('root');
if (host) {
  // Yayınlanmış sürümde sayfa yeni sürümle yenilenirse, önceki oyun durumu `claude.hot` üzerinden geri gelir.
  const hot = (window as unknown as { claude?: { hot?: { ready?: (fn: () => void) => void } } }).claude?.hot;
  const start = (): void => createRoot(host).render(<App />);
  if (hot?.ready) hot.ready(start);
  else start();
}
