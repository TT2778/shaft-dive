import { TWO_PI } from '../core/collision';

interface SpeedRay {
  angle: number;
  cos: number;
  sin: number;
  phase: number;
  speed: number;
  innerFrac: number;
  lengthFrac: number;
  width: number;
  isAmber: boolean;
}

const RAY_COUNT = 44;

/**
 * 极简屏幕边缘放射状速度线层（零 GC 2D Canvas 叠加）。
 * 仅在按住 DIVE 俯冲时按 diveBlend 平滑淡入，线条仅分布于画面外缘，完全不遮挡深井中心视野。
 */
export class SpeedLinesOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly rays: SpeedRay[] = [];

  private width = 1;
  private height = 1;
  private dpr = 1;
  private wasClear = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });

    // 确定性预分配全部放射射线，全程零运行时分配
    let seed = 918273;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < RAY_COUNT; i += 1) {
      const jitter = (rand() - 0.5) * (TWO_PI / RAY_COUNT) * 0.72;
      const angle = (i / RAY_COUNT) * TWO_PI + jitter;
      this.rays.push({
        angle,
        cos: Math.cos(angle),
        sin: Math.sin(angle),
        phase: rand(),
        speed: 1.5 + rand() * 1.4,
        innerFrac: 0.44 + rand() * 0.16,
        lengthFrac: 0.18 + rand() * 0.24,
        width: 0.9 + rand() * 1.15,
        isAmber: rand() < 0.38,
      });
    }
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(pixelRatio, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    if (this.ctx) {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    this.wasClear = false;
  }

  public update(realDelta: number, diveBlend: number, speedRatio: number): void {
    const ctx = this.ctx;
    if (!ctx) return;

    if (diveBlend < 0.015) {
      if (!this.wasClear) {
        ctx.clearRect(0, 0, this.width, this.height);
        this.wasClear = true;
      }
      return;
    }

    this.wasClear = false;
    ctx.clearRect(0, 0, this.width, this.height);

    const cx = this.width * 0.5;
    const cy = this.height * 0.52;
    const maxRadius = Math.hypot(cx, cy) * 1.06;
    const advance = realDelta * (1.2 + diveBlend * 2.1) * Math.max(0.8, speedRatio);

    ctx.lineCap = 'round';

    for (let i = 0; i < this.rays.length; i += 1) {
      const ray = this.rays[i];
      ray.phase = (ray.phase + advance * ray.speed) % 1;

      const startNorm = ray.innerFrac + ray.phase * 0.42;
      const endNorm = startNorm + ray.lengthFrac * (0.7 + diveBlend * 0.65);

      const r0 = startNorm * maxRadius;
      const r1 = endNorm * maxRadius;

      // 射线在中段最亮，两端平滑衰减
      const lifeFade = Math.sin(ray.phase * Math.PI);
      const alpha = diveBlend * (0.18 + lifeFade * 0.42);
      if (alpha <= 0.01) continue;

      ctx.strokeStyle = ray.isAmber
        ? `rgba(255, 159, 28, ${alpha.toFixed(3)})`
        : `rgba(236, 239, 243, ${(alpha * 0.72).toFixed(3)})`;
      ctx.lineWidth = ray.width;

      ctx.beginPath();
      ctx.moveTo(cx + ray.cos * r0, cy + ray.sin * r0);
      ctx.lineTo(cx + ray.cos * r1, cy + ray.sin * r1);
      ctx.stroke();
    }
  }
}
