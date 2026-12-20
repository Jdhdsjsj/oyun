import { useEffect, useRef, useState, type MutableRefObject, type ReactElement, type ReactNode } from 'react';
import type { ObjectTypeId } from '../sim/config';
import type { Snapshot } from '../sim/engine';
import type { GameState, Rot } from '../sim/types';
import { SceneView, type Overlays, type Quality } from '../three/SceneView';
import { IconWarn } from './icons';
import type { Placement } from './types';

interface Props {
  state: GameState;
  snap: Snapshot;
  placement: Placement | null;
  selectedId: number | null;
  overlays: Overlays;
  quality: Quality;
  sceneRef: MutableRefObject<SceneView | null>;
  onPlace: (type: ObjectTypeId, x: number, z: number, rot: Rot) => void;
  onSelect: (id: number | null) => void;
  onHover: (id: number | null) => void;
  onCancel: () => void;
  /** Üstte eğitim şeridi varken diğer katmanlar aşağı kayar. */
  hasTutorial?: boolean;
  children?: ReactNode;
}

/** 3D sahnenin React tarafındaki kabuğu: sahneyi kurar, durumu ona aktarır, hata olursa açıklar. */
export function Viewport(props: Props): ReactElement {
  const { state, snap, placement, selectedId, overlays, quality, sceneRef, children } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let view: SceneView;
    try {
      view = new SceneView(host, {
        onPlace: (type, x, z, rot) => latest.current.onPlace(type, x, z, rot),
        onSelect: (id) => latest.current.onSelect(id),
        onHover: (id) => latest.current.onHover(id),
        onCancel: () => latest.current.onCancel(),
        onContextLost: () =>
          setError('3D görünüm durdu: ekran kartı bağlantısı kesildi. Oyun durumun güvende; sayfayı yenileyince otomatik kayıttan devam edebilirsin.'),
      });
    } catch {
      setError('3D görünüm başlatılamadı: bu tarayıcı ya da cihaz WebGL desteklemiyor. Güncel bir Chrome, Edge ya da Firefox ile ve donanım hızlandırma açıkken tekrar dene.');
      return undefined;
    }
    sceneRef.current = view;
    const p = latest.current;
    view.setOverlays(p.overlays);
    view.setQuality(p.quality);
    view.setState(p.state, p.snap);
    view.setPlacement(p.placement?.type ?? null, p.placement?.rot ?? 0, p.placement?.moveId ?? null);
    view.setSelected(p.selectedId);
    return () => {
      sceneRef.current = null;
      view.dispose();
    };
  }, [sceneRef]);

  useEffect(() => { sceneRef.current?.setState(state, snap); }, [sceneRef, state, snap]);
  useEffect(() => { sceneRef.current?.setPlacement(placement?.type ?? null, placement?.rot ?? 0, placement?.moveId ?? null); }, [sceneRef, placement]);
  useEffect(() => { sceneRef.current?.setSelected(selectedId); }, [sceneRef, selectedId]);
  useEffect(() => { sceneRef.current?.setOverlays(overlays); }, [sceneRef, overlays]);
  useEffect(() => { sceneRef.current?.setQuality(quality); }, [sceneRef, quality]);

  return (
    <main className={`viewport${props.hasTutorial ? ' has-tutorial' : ''}`} aria-label="Veri merkezi odası">
      <div ref={hostRef} className="viewport-canvas" />
      {error && (
        <div className="viewport-error" role="alert">
          <IconWarn />
          <div>
            <strong>3D görünüm kullanılamıyor</strong>
            <p>{error}</p>
          </div>
        </div>
      )}
      {children}
    </main>
  );
}
