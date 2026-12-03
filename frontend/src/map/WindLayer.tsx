import type { Size, View } from './geo';
import { windArrows, type WindGrid } from './wind';

/** Arrows over the radar: longer, thicker and brighter as the wind gets stronger. */
export function WindLayer({ grid, view, size }: { grid: WindGrid; view: View; size: Size }) {
  return (
    <svg class="wind" width={size.w} height={size.h} aria-hidden="true">
      {windArrows(grid, view, size).map((a) => {
        const s = Math.min(1, a.mph / 30);
        const half = (10 + s * 20) / 2;
        return (
          <path
            key={a.key}
            d={`M${-half} 0H${half}M${half - 5} -4L${half} 0L${half - 5} 4`}
            transform={`translate(${a.x.toFixed(1)} ${a.y.toFixed(1)}) rotate(${a.angle.toFixed(0)})`}
            stroke={a.mph < 10 ? '#9aa3ae' : a.mph < 20 ? '#e5e7eb' : '#fff'}
            stroke-width={(1.2 + s * 1.2).toFixed(1)}
            opacity={(0.45 + s * 0.55).toFixed(2)}
          />
        );
      })}
    </svg>
  );
}
