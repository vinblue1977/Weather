import { useEffect, useRef, useState } from 'preact/hooks';

import { recolor } from './radarColor';

interface Props {
  url: string;
  left: number;
  top: number;
  onOk: () => void;
  onErr: () => void;
}

/** One canvas is reused for every tile, so recolouring allocates no canvas per tile. */
let scratch: HTMLCanvasElement | null = null;

/** The recoloured tile as a PNG blob, or null when the canvas is missing or tainted (NOAA stopped allowing CORS reads). */
function recolored(img: HTMLImageElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      scratch ??= document.createElement('canvas');
      scratch.width = img.naturalWidth;
      scratch.height = img.naturalHeight;
      const ctx = scratch.getContext('2d', { willReadFrequently: true });
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, scratch.width, scratch.height);
      recolor(pixels.data);
      ctx.putImageData(pixels, 0, 0);
      scratch.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/**
 * One radar tile with the weak echoes recoloured (see radarColor.ts). The tile is first loaded with CORS so a canvas can
 * read its pixels, and stays hidden until the recoloured copy is ready, so the dull original never flashes. If NOAA stops
 * allowing CORS reads, or the canvas is unavailable, the plain tile is shown instead: radar never breaks over a colour
 * change. The tile counts as loaded as soon as NOAA's image arrives, and as failed only when the plain (non-CORS) load
 * fails too. Mount it with a key that includes the url: a new url is a new tile.
 */
export function RadarTile({ url, left, top, onOk, onErr }: Props) {
  const [src, setSrc] = useState(url);
  const [cors, setCors] = useState(true);
  const [ready, setReady] = useState(false);
  const phase = useRef<'loading' | 'loaded' | 'swapped'>('loading');
  const blobUrl = useRef<string | null>(null);
  const alive = useRef(true);

  useEffect(
    () => () => {
      alive.current = false;
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    },
    [],
  );

  const onLoad = (e: Event) => {
    if (phase.current === 'swapped') {
      setReady(true); // the recoloured copy finished loading
      return;
    }
    if (phase.current === 'loaded') return;
    phase.current = 'loaded';
    onOk();
    if (!cors) {
      setReady(true);
      return;
    }
    void recolored(e.currentTarget as HTMLImageElement).then((blob) => {
      if (!alive.current) return;
      if (!blob) {
        setReady(true); // keep the plain tile
        return;
      }
      phase.current = 'swapped';
      blobUrl.current = URL.createObjectURL(blob);
      setSrc(blobUrl.current);
    });
  };

  const onError = (e: Event) => {
    if (phase.current !== 'loading') {
      if (phase.current === 'swapped') {
        // The recoloured copy could not be shown: fall back to the plain tile.
        phase.current = 'loaded';
        setCors(false);
        setSrc(url);
        setReady(true);
      }
      return;
    }
    if (cors) {
      // Retry without CORS. Reassigning src makes the browser fetch again instead of trusting the failed attempt.
      const img = e.currentTarget as HTMLImageElement;
      setCors(false);
      img.removeAttribute('crossorigin');
      img.src = url;
      return;
    }
    onErr();
  };

  return <img class={ready ? 'tile radar' : 'tile radar wait'} alt="" draggable={false} crossorigin={cors ? 'anonymous' : undefined} src={src} style={{ left: `${left}px`, top: `${top}px` }} onLoad={onLoad} onError={onError} />;
}
