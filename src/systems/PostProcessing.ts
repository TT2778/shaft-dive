import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * 选择性 HDR Bloom 后处理管线 + 移动端性能自适应降级守卫。
 *
 * - 调低 Bloom 强度（0.24）并抬高亮度阈值（1.28），彻底避免靠近或连撞琥珀脆板时
 *   出现全屏亮黄/纯白过曝，仅让锐利警示描边与角色背脊能量条呈现克制发光。
 * - 实时监控帧耗时：持续低于 46 FPS 达 1.5 秒自动关闭后处理保 60FPS。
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
      0.24, // 克制防过曝强度
      0.22, // 紧凑锐利泛光半径
      1.28, // 高阈值：仅 HDR 警示线、脉冲琥珀描边与角色能量条泛光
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
