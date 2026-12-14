import { useEffect, useRef, useState } from 'preact/hooks';

import { recolor } from './radarColor';
import { tilePhases, type TempGrid } from './temperature';

interface Props {
  url: string;
  /** The tile's XYZ address, to look up the air temperature under it. */
  z: number;
  x: number;
  y: number;
  /** Temperatures for rain-or-snow colours: null = none (draw rain), 'pending' = still loading (hold the tile). */
  temps?: TempGrid | null | 'pending';
  left: number;
  top: number;
  onOk: () => void;
  onErr: () => void;
  /** Called once the tile is drawn (downloaded and recoloured, or the plain tile). */
  onReady?: () => void;
  /** Called when the tile unmounts. */
  onGone?: () => void;
  /** Hide this tile: a newer frame's tile at the same spot is ready. */
  covered?: boolean;
}

/** One canvas is reused for every tile, so recolouring allocates no canvas per tile. */
let scratch: HTMLCanvasElement | null = null;

/** A tile's original pixels, kept so it can be recoloured again when better temperatures arrive. */
interface Snapshot {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function context(width: number, height: number): CanvasRenderingContext2D | null {
  scratch ??= document.createElement('canvas');
  scratch.width = width;
  scratch.height = height;
  return scratch.getContext('2d', { willReadFrequently: true });
}

/** The tile's pixels, or null when the canvas is missing or tainted (NOAA stopped allowing CORS reads). */
function snapshot(img: HTMLImageElement): Snapshot | null {
  try {
    const ctx = context(img.naturalWidth, img.naturalHeight);
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
    return { data: new Uint8ClampedArray(pixels.data), width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  }
}

/** The snapshot recoloured as a PNG blob (null if that fails). */
function recolored(snap: Snapshot, phases: Uint8Array | null): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const ctx = context(snap.width, snap.height);
      if (!ctx) return resolve(null);
      const px = new Uint8ClampedArray(snap.data);
      recolor(px, snap.width || 256, phases);
      const out = ctx.getImageData(0, 0, snap.width, snap.height);
      out.data.set(px);
      ctx.putImageData(out, 0, 0);
      scratch?.toBlob((b) => resolve(b), 'image/png');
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
export function RadarTile({ url, z, x, y, temps = null, left, top, onOk, onErr, onReady, onGone, covered = false }: Props) {
  const [src, setSrc] = useState(url);
  const [cors, setCors] = useState(true);
  const [ready, setReady] = useState(false);
  const phase = useRef<'loading' | 'loaded' | 'swapped'>('loading');
  const blobUrl = useRef<string | null>(null);
  const alive = useRef(true);
  const snap = useRef<Snapshot | null>(null);
  /** The temperatures the shown copy was drawn with (undefined: not drawn yet), and a counter so a late result cannot overwrite a newer one. */
  const used = useRef<TempGrid | null | undefined>(undefined);
  const run = useRef(0);

  useEffect(
    () => () => {
      alive.current = false;
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    },
    [],
  );

  /** Draws the tile with these temperatures (null = all rain), unless it already is. */
  const paint = (t: TempGrid | null) => {
    const s = snap.current;
    if (!s || used.current === t) return;
    used.current = t;
    const mine = ++run.current;
    void recolored(s, t ? tilePhases(t, z, x, y) : null).then((blob) => {
      if (!alive.current || mine !== run.current) return;
      if (!blob) {
        setReady(true); // keep what is shown
        return;
      }
      phase.current = 'swapped';
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
      blobUrl.current = URL.createObjectURL(blob);
      setSrc(blobUrl.current);
    });
  };

  const onLoad = (e: Event) => {
    if (phase.current === 'swapped') {
      setReady(true); // a recoloured copy finished loading
      return;
    }
    if (phase.current === 'loaded') return;
    phase.current = 'loaded';
    onOk();
    snap.current = cors ? snapshot(e.currentTarget as HTMLImageElement) : null;
    if (!snap.current) {
      setReady(true); // the plain tile
      return;
    }
    // Do not wait for the temperatures: draw as rain now (nothing blank), then redraw when they arrive.
    paint(temps === 'pending' ? null : temps);
  };

  // New temperatures (the first answer, or a refresh): redraw tiles already on screen.
  useEffect(() => {
    if (temps !== 'pending') paint(temps);
  }, [temps]);

  useEffect(() => () => onGone?.(), []);
  useEffect(() => {
    if (ready) onReady?.();
  }, [ready]);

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

  return <img class={ready && !covered ? 'tile radar' : 'tile radar wait'} alt="" draggable={false} crossorigin={cors ? 'anonymous' : undefined} src={src} style={{ left: `${left}px`, top: `${top}px` }} onLoad={onLoad} onError={onError} />;
}
