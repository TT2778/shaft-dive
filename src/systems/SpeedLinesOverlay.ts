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

const RAY_COUNT = 48;

/**
 * 俯冲外围速度反馈叠加层（零 GC 2D Canvas）：
 * 1. 屏幕四周清晰克制的琥珀色放射状速度线（严格保留中心 3D 深井与角色视线无遮挡）；
 * 2. 俯冲时轻微收缩的边缘暗角（Peripheral Vignette），无需抬头看字即可直观感知极速状态。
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
        speed: 1.6 + rand() * 1.5,
        innerFrac: 0.48 + rand() * 0.16,
        lengthFrac: 0.18 + rand() * 0.24,
        width: 1.0 + rand() * 1.25,
        isAmber: rand() < 0.72, // 以清晰克制的琥珀色为主，混入少量冷白高光线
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
    const cy = this.height * 0.5;
    const maxRadius = Math.hypot(cx, cy) * 1.06;

    // 1. 轻微边缘暗角收缩（聚焦隧道中心视线）
    const innerHole = maxRadius * (0.58 - diveBlend * 0.1);
    const vig = ctx.createRadialGradient(cx, cy, innerHole, cx, cy, maxRadius);
    vig.addColorStop(0, 'rgba(8, 10, 14, 0)');
    vig.addColorStop(0.76, `rgba(14, 10, 8, ${(diveBlend * 0.22).toFixed(3)})`);
    vig.addColorStop(1, `rgba(28, 14, 4, ${(diveBlend * 0.42).toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. 放射状琥珀速度线
    const advance = realDelta * (1.35 + diveBlend * 2.2) * Math.max(0.8, speedRatio);
    ctx.lineCap = 'round';

    for (let i = 0; i < this.rays.length; i += 1) {
      const ray = this.rays[i];
      ray.phase = (ray.phase + advance * ray.speed) % 1;

      const startNorm = ray.innerFrac + ray.phase * 0.4;
      const endNorm = startNorm + ray.lengthFrac * (0.72 + diveBlend * 0.65);

      const r0 = startNorm * maxRadius;
      const r1 = endNorm * maxRadius;

      const lifeFade = Math.sin(ray.phase * Math.PI);
      const alpha = diveBlend * (0.2 + lifeFade * 0.44);
      if (alpha <= 0.01) continue;

      ctx.strokeStyle = ray.isAmber
        ? `rgba(255, 159, 28, ${alpha.toFixed(3)})`
        : `rgba(236, 239, 243, ${(alpha * 0.65).toFixed(3)})`;
      ctx.lineWidth = ray.width;

      ctx.beginPath();
      ctx.moveTo(cx + ray.cos * r0, cy + ray.sin * r0);
      ctx.lineTo(cx + ray.cos * r1, cy + ray.sin * r1);
      ctx.stroke();
    }
  }
}
