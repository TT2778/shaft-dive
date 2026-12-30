import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * 选择性 HDR Bloom 后处理管线 + 移动端性能自适应降级守卫。
 *
 * - 使用显式 HalfFloatType RenderTarget 保留 HDR > 1.0 亮度值，配合 threshold = 1.08
 *   确保仅发光琥珀脆板（#FF9F1C）与朱红边缘警示线（#E63946）泛光，建筑白灰混凝土保持干净锐利。
 * - 实时监控帧耗时：当移动端或低配 GPU 持续低于 46 FPS 达到 1.5 秒时，自动关闭后处理并切换回
 *   直出渲染，优先保证 60FPS 街机操控流畅度。
 */
export class PostProcessingPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;

  private enabled = true;
  private autoDegraded = false;
  private slowAccumSec = 0;
  private warmupFrames = 24;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const isCoarseMobile =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);

    // 桌面端开启 4x MSAA HalfFloatTarget，移动端关闭 MSAA 降低带宽开销
    this.renderTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: !isCoarseMobile && renderer.capabilities.isWebGL2 ? 4 : 0,
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42, // 克制高级的泛光强度
      0.28, // 紧凑精致的泛光半径
      1.08, // 高阈值：仅 HDR > 1.08 的琥珀脆板与朱红警示线泛光，混凝土保持锐利
    );
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.bloomPass.resolution.set(w, h);
  }

  /** 执行单帧渲染，并在帧率吃紧时自动降级后处理保 60FPS。 */
  public render(realDelta: number, monitorPerformance: boolean): void {
    if (this.enabled) {
      this.composer.render();

      if (monitorPerformance) {
        if (this.warmupFrames > 0) {
          this.warmupFrames -= 1;
        } else if (realDelta > 1 / 46) {
          this.slowAccumSec += realDelta;
          if (this.slowAccumSec >= 1.5) {
            this.enabled = false;
            this.autoDegraded = true;
          }
        } else {
          this.slowAccumSec = Math.max(0, this.slowAccumSec - realDelta * 1.5);
        }
      }
      return;
    }

    this.renderer.render(this.scene, this.camera);
  }

  public setEnabled(flag: boolean): void {
    this.enabled = flag;
    if (flag) {
      this.autoDegraded = false;
      this.slowAccumSec = 0;
      this.warmupFrames = 24;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isAutoDegraded(): boolean {
    return this.autoDegraded;
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.renderTarget.dispose();
    this.composer.dispose();
  }
}
