import { clamp, noise } from '../brainPixels';
import { usePixelCanvas } from '../usePixelCanvas';
import './pixel-marks.css';

const LEVELS = [0.16, 0.36, 0.64, 1];

/** Čtverečky v pravém horním rohu plochy. K textu řídnou a skoro stojí, je to pozadí. */
export default function HeadGrid({ cols = 58, rows = 15 }: { cols?: number; rows?: number }) {
  const canvas = usePixelCanvas({
    cols,
    rows,
    cell: 6,
    side: 0.84,
    fps: 12,
    draw: (plot, now, reduced) => {
      for (let x = 0; x < cols; x += 1) {
        for (let y = 0; y < rows; y += 1) {
          const density = clamp((x / cols - 0.32) / 0.68) * clamp(1.1 - y / rows);
          const seed = noise(x * 13 + y * 47);
          if (seed >= density * 0.95) continue;
          const wave = reduced ? 0 : Math.max(0, Math.sin(now * 1.05 * (1 + Math.floor(seed * 2)) + seed * 40));
          plot(x, y, density * (0.05 + 0.1 * LEVELS[Math.min(3, Math.floor(wave * 4))]));
        }
      }
    },
  });
  return <canvas ref={canvas} className="bb-grid" aria-hidden="true" style={{ width: cols * 6, height: rows * 6 }} />;
}
