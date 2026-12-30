import * as THREE from 'three';
import {
  loadAssetBundle,
  type LoadedAssetBundle,
} from '../assets/AssetBundle';
import { computeAdaptiveVerticalFov } from '../core/cameraMath';
import {
  computeRelativeAngle,
  evaluateNearMiss,
  evaluateRingCollision,
  normalizeAngle,
  type PlayerCollisionState,
} from '../core/collision';
import { createSeededRandom } from '../core/random';
import { ObstaclePool } from '../scene/ObstaclePool';
import { ShaftPool } from '../scene/ShaftPool';
import { AudioSystem } from '../systems/AudioSystem';
import { HudController, type GamePhase, type HudSnapshot, type RecordStatus } from '../systems/HudController';
import { InputController, type InputElements, type InputFrame } from '../systems/InputController';
import { PostProcessingPipeline } from '../systems/PostProcessing';
import { SpeedLinesOverlay } from '../systems/SpeedLinesOverlay';
import {
  AMBER_ANGLE_MARGIN,
  AMBER_SHATTER_BASE_SCORE,
  BASE_CAMERA_FOV,
  BASE_DEPTH_SCORE_RATE,
  BASE_FALL_SPEED,
  COLOR_AMBER,
  COMBO_DECAY_SECONDS,
  DIVE_FOV_BOOST,
  DIVE_MULTIPLIER,
  DIVE_SPEED_MULTIPLIER,
  HITSTOP_SHATTER_SECONDS,
  KEYBOARD_MAX_TURN_SPEED,
  KEYBOARD_TURN_ACCEL,
  KEYBOARD_TURN_DECAY,
  MAX_BONUS_FALL_SPEED,
  MAX_CAMERA_FOV,
  NEAR_MISS_ANGLE_RAD,
  NEAR_MISS_BONUS_SCORE,
  NORMAL_MULTIPLIER,
  PLAYER_HALF_DEPTH,
  PLAYER_ORBIT_RADIUS,
  PLAYER_WORLD_ANGLE,
  RESTART_LOCKOUT_SECONDS,
  ROTATION_STAGE_SECONDS,
  SOLID_ANGLE_MARGIN,
} from './config';

export interface ShaftDiveDiagnostics {
  phase: GamePhase;
  fps: number;
  playerZ: number;
  shaftAngle: number;
  score: number;
  multiplier: number;
  combo: number;
  nearMissCount: number;
  bestScore: number;
  runElapsed: number;
  isDiving: boolean;
  rotationActive: boolean;
  fov: number;
  pixelRatio: number;
  drawCalls: number;
  triangles: number;
  assetsReady: boolean;
  concreteSource: string;
  envSource: string;
  loadedAudioCount: number;
  bloomEnabled: boolean;
  bloomAutoDegraded: boolean;
  start: () => void;
  restart: () => void;
  setBloomEnabled: (enabled: boolean) => void;
  forceRotationStage: () => void;
}

declare global {
  interface Window {
    __SHAFT_DIVE__?: ShaftDiveDiagnostics;
  }
}

function pseudoNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * 《SHAFT DIVE（深井穿刺）》主游戏控制器。
 * 集成建筑混凝土白灰 + 朱红警示线 + 发光琥珀脆板视觉定调、选择性 HDR Bloom（含移动端性能自保）、
 * 放射状速度线、45ms Hit-Stop、五声音阶连击与擦边险过反馈。
 */
export class ShaftDiveGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly postProcessing: PostProcessingPipeline;
  private readonly speedLines: SpeedLinesOverlay;

  private readonly worldGroup = new THREE.Group();
  private readonly shaftPool: ShaftPool;
  private readonly obstaclePool: ObstaclePool;
  private readonly audio = new AudioSystem();
  private readonly hud: HudController;
  private readonly input: InputController;

  private assetBundle: LoadedAssetBundle | null = null;
  private assetsReady = false;

  private readonly playerLight: THREE.PointLight;
  private readonly diveLight: THREE.PointLight;

  private readonly inputFrame: InputFrame = {
    keyboardSteer: 0,
    touchRotateDelta: 0,
    isDiving: false,
  };
  private readonly collisionState: PlayerCollisionState = {
    prevZ: 0,
    currZ: 0,
    halfDepth: PLAYER_HALF_DEPTH,
    worldAngle: PLAYER_WORLD_ANGLE,
    shaftAngle: 0,
    isDiving: false,
    solidAngleMargin: SOLID_ANGLE_MARGIN,
    amberAngleMargin: AMBER_ANGLE_MARGIN,
  };
  private readonly hudSnapshot: HudSnapshot = {
    phase: 'ready',
    score: 0,
    multiplier: NORMAL_MULTIPLIER,
    combo: 0,
    comboDecayRatio: 0,
    maxCombo: 0,
    bestScore: 0,
    isNewRecord: false,
    recordStatus: 'none',
    depthMeters: 0,
    isDiving: false,
    rotationActive: false,
    canRestart: false,
    deathReason: '',
  };

  // 游戏状态
  private phase: GamePhase = 'ready';
  private rng: () => number = createSeededRandom(20261230);
  private runSeedCounter = 1;
  private playerZ = 0;
  private shaftAngle = 0;
  private angularVelocity = 0;
  private cameraBank = 0;
  private diveBlend = 0;
  private currentSpeedRatio = 1;
  private score = 0;
  private combo = 0;
  private comboDecayTimer = 0;
  private maxCombo = 0;
  private nearMissCount = 0;
  private bestScore = 0;
  private runStartBestScore = 0;
  private isNewRecord = false;
  private runElapsed = 0;
  private deathElapsed = 0;
  private deathReason = '';

  // 手感系统（trauma 震动、FOV 冲击、45ms Hit-Stop）
  private trauma = 0;
  private shakeClock = 0;
  private fovPunch = 0;
  private hitstopRemaining = 0;

  // 主循环与帧率统计
  private rafId = 0;
  private lastFrameMs = 0;
  private smoothedFps = 60;
  private viewportAspect = 1;
  private disposed = false;

  private readonly boundResize: () => void;
  private readonly boundFrame: (nowMs: number) => void;

  constructor(
    speedLinesCanvas: HTMLCanvasElement,
    inputElements: InputElements,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      canvas: inputElements.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0e14);
    this.scene.fog = new THREE.FogExp2(0x0b0e14, 0.0086);
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(BASE_CAMERA_FOV, 1, 0.25, 220);

    // 建筑极简照明：高对比冷白底光 + 随身主点光 + 琥珀俯冲光
    const hemi = new THREE.HemisphereLight(0xe4ecfa, 0x1a202c, 0.58);
    this.scene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xf6f8fc, 0.78);
    dirLight.position.set(2, 6, 12);
    this.scene.add(dirLight);

    this.playerLight = new THREE.PointLight(0xeef2f7, 40, 86, 1.35);
    this.scene.add(this.playerLight);

    this.diveLight = new THREE.PointLight(COLOR_AMBER, 0, 74, 1.38);
    this.scene.add(this.diveLight);

    this.shaftPool = new ShaftPool();
    this.obstaclePool = new ObstaclePool();
    this.worldGroup.add(this.shaftPool.group, this.obstaclePool.group);
    this.scene.add(this.worldGroup);

    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera,
    );
    this.speedLines = new SpeedLinesOverlay(speedLinesCanvas);

    this.hud = new HudController();
    this.bestScore = this.hud.loadBestScore();

    this.input = new InputController(inputElements, {
      onUserGesture: () => this.audio.unlock(),
      onPrimaryAction: () => this.handlePrimaryAction(),
      onPauseToggle: () => this.togglePause(),
      onResumeAction: () => this.resumeFromPause(),
      onRestartAction: () => this.startRun(true),
    });

    this.boundResize = this.handleResize.bind(this);
    this.boundFrame = this.onFrame.bind(this);

    window.addEventListener('resize', this.boundResize);
    window.addEventListener('orientationchange', this.boundResize);

    this.prepareNewRun('ready');
    this.handleResize();
    this.exposeDiagnostics();
    this.bootAssets();

    this.lastFrameMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.boundFrame);
  }

  private bootAssets(): void {
    const labelMap: Record<string, string> = {
      'SYNCING PBR & HDRI': '加载建筑材质与环境光',
      'CONCRETE DIFFUSE': '加载混凝土贴图',
      'CONCRETE ROUGHNESS': '加载粗糙度贴图',
      'CONCRETE NORMAL': '加载法线贴图',
      'STUDIO HDRI PMREM': '烘焙棚拍环境反射',
      READY: '资源就绪',
    };
    void loadAssetBundle(this.renderer, (info) => {
      if (!this.disposed) {
        const zhLabel = labelMap[info.label] ?? '加载街机音效';
        this.hud.setLoadProgress(info.progress, zhLabel);
      }
    }).then((bundle) => {
      if (this.disposed) {
        bundle.dispose();
        return;
      }
      this.assetBundle = bundle;
      this.assetsReady = true;

      this.scene.environment = bundle.envMap;
      this.shaftPool.applyConcreteTextures(bundle.concrete);
      this.obstaclePool.applyConcreteTextures(bundle.concrete);
      this.audio.attachAudioBuffers(bundle.audioBuffers);
      this.updateDiagnosticsSnapshot();
    });
  }

  private handlePrimaryAction(): void {
    if (this.phase === 'ready') {
      this.startRun(false);
      return;
    }
    if (this.phase === 'dead' && this.deathElapsed >= RESTART_LOCKOUT_SECONDS) {
      this.startRun(true);
    }
  }

  public togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.input.clearAllInputs();
      this.audio.setDiveMetrics(0, 1);
    } else if (this.phase === 'paused') {
      this.resumeFromPause();
    }
  }

  public resumeFromPause(): void {
    if (this.phase === 'paused') {
      this.phase = 'playing';
      this.audio.playStart(false);
    }
  }

  public startRun(isRestart = false): void {
    this.prepareNewRun('playing');
    this.audio.playStart(isRestart);
  }

  private prepareNewRun(targetPhase: GamePhase): void {
    this.phase = targetPhase;
    this.runSeedCounter += 1;
    this.rng = createSeededRandom(20261230 + this.runSeedCounter * 7919);

    this.playerZ = 0;
    this.shaftAngle = 0;
    this.angularVelocity = 0;
    this.cameraBank = 0;
    this.diveBlend = 0;
    this.currentSpeedRatio = 1;
    this.score = 0;
    this.combo = 0;
    this.comboDecayTimer = 0;
    this.maxCombo = 0;
    this.nearMissCount = 0;
    this.runStartBestScore = Math.floor(this.bestScore);
    this.isNewRecord = false;
    this.runElapsed = 0;
    this.deathElapsed = 0;
    this.deathReason = '';
    this.trauma = 0;
    this.fovPunch = 0;
    this.hitstopRemaining = 0;

    this.worldGroup.rotation.z = 0;
    this.shaftPool.reset(0);
    this.obstaclePool.reset(this.rng);
    this.audio.setDiveMetrics(0, 1);
    this.speedLines.update(0, 0, 1);
    this.syncCamera(0);
  }

  private handleResize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.viewportAspect = width / height;

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = this.viewportAspect;
    this.updateCameraProjection();

    this.postProcessing.resize(width, height, pixelRatio);
    this.speedLines.resize(width, height, pixelRatio);
  }

  private updateCameraProjection(): void {
    const dynamicBase = BASE_CAMERA_FOV + this.diveBlend * DIVE_FOV_BOOST + this.fovPunch;
    const adaptedFov = computeAdaptiveVerticalFov(
      dynamicBase,
      this.viewportAspect,
      MAX_CAMERA_FOV,
    );
    if (Math.abs(this.camera.fov - adaptedFov) > 0.02) {
      this.camera.fov = adaptedFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private onFrame(nowMs: number): void {
    if (this.disposed) {
      return;
    }
    this.rafId = window.requestAnimationFrame(this.boundFrame);

    const rawDelta = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const realDelta = Math.min(Math.max(rawDelta, 0.001), 0.05);

    const instFps = 1 / realDelta;
    this.smoothedFps = this.smoothedFps * 0.9 + instFps * 0.1;

    this.step(realDelta);
    this.postProcessing.render(realDelta, this.phase === 'playing');
    this.updateDiagnosticsSnapshot();
  }

  private step(realDelta: number): void {
    const input = this.input.sample(this.inputFrame);
    let gameplayDelta = realDelta;

    // 45ms Hit-Stop 仅缩放玩法步长，渲染、碎片与相机反馈保持 60FPS 流畅
    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - realDelta);
      gameplayDelta = realDelta * 0.06;
    }

    if (this.phase === 'ready') {
      this.playerZ -= 9 * realDelta;
      this.shaftAngle = normalizeAngle(this.shaftAngle + 0.14 * realDelta);
      this.worldGroup.rotation.z = this.shaftAngle;
      this.shaftPool.update(this.playerZ, 0);
      this.obstaclePool.update(0, realDelta, this.playerZ, 0, this.rng);
      this.speedLines.update(realDelta, 0, 1);
    } else if (this.phase === 'playing') {
      this.updatePlaying(gameplayDelta, realDelta, input);
      this.speedLines.update(realDelta, this.diveBlend, this.currentSpeedRatio);
    } else if (this.phase === 'paused') {
      // 暂停状态冻结模拟与碎片，仅保持静止画面渲染
      this.audio.setDiveMetrics(0, 1);
      this.speedLines.update(0, 0, 1);
    } else {
      this.deathElapsed += realDelta;
      this.diveBlend = THREE.MathUtils.lerp(this.diveBlend, 0, Math.min(1, realDelta * 10));
      this.audio.setDiveMetrics(0, 1);
      this.obstaclePool.update(0, realDelta, this.playerZ, this.runElapsed, this.rng);
      this.shaftPool.setDiveIntensity(this.diveBlend);
      this.speedLines.update(realDelta, this.diveBlend, 1);
    }

    this.syncCamera(realDelta);
    this.syncHud(realDelta, this.phase === 'playing' && input.isDiving);
  }

  private updatePlaying(
    gameplayDelta: number,
    realDelta: number,
    input: InputFrame,
  ): void {
    this.runElapsed += gameplayDelta;

    // 1. 俯冲平滑过渡（低延迟响应）
    const diveTarget = input.isDiving ? 1 : 0;
    this.diveBlend = THREE.MathUtils.lerp(
      this.diveBlend,
      diveTarget,
      1 - Math.exp(-realDelta * 15),
    );

    // 2. 深井旋转
    if (input.keyboardSteer !== 0) {
      const targetVel = -input.keyboardSteer * KEYBOARD_MAX_TURN_SPEED;
      const stepVel = KEYBOARD_TURN_ACCEL * gameplayDelta;
      if (this.angularVelocity < targetVel) {
        this.angularVelocity = Math.min(targetVel, this.angularVelocity + stepVel);
      } else {
        this.angularVelocity = Math.max(targetVel, this.angularVelocity - stepVel);
      }
    } else {
      this.angularVelocity *= Math.exp(-KEYBOARD_TURN_DECAY * gameplayDelta);
      if (Math.abs(this.angularVelocity) < 0.002) {
        this.angularVelocity = 0;
      }
    }

    const totalDeltaAngle = this.angularVelocity * gameplayDelta + input.touchRotateDelta;
    this.shaftAngle = normalizeAngle(this.shaftAngle + totalDeltaAngle);
    this.worldGroup.rotation.z = this.shaftAngle;

    const instantAngularRate =
      gameplayDelta > 0.0001 ? totalDeltaAngle / gameplayDelta : 0;
    const targetBank = THREE.MathUtils.clamp(-instantAngularRate * 0.045, -0.14, 0.14);
    this.cameraBank = THREE.MathUtils.lerp(
      this.cameraBank,
      targetBank,
      1 - Math.exp(-realDelta * 12),
    );

    // 3. 沿 -Z 轴持续下坠 + 动态低频风声升调
    const speedRamp = Math.min(MAX_BONUS_FALL_SPEED, this.runElapsed * 0.28);
    const baseSpeed = BASE_FALL_SPEED + speedRamp;
    const speedMult = 1 + (DIVE_SPEED_MULTIPLIER - 1) * this.diveBlend;
    const fallSpeed = baseSpeed * speedMult;
    this.currentSpeedRatio = fallSpeed / BASE_FALL_SPEED;
    this.audio.setDiveMetrics(this.diveBlend, this.currentSpeedRatio);

    const prevZ = this.playerZ;
    const dz = fallSpeed * gameplayDelta;
    const currZ = prevZ - dz;
    this.playerZ = currZ;

    // 4. 更新对象池
    this.shaftPool.update(currZ, this.diveBlend);
    this.obstaclePool.update(gameplayDelta, realDelta, currZ, this.runElapsed, this.rng);

    // 5. 纯数学碰撞与擦边险过判定（src/core/collision.ts）
    this.collisionState.prevZ = prevZ;
    this.collisionState.currZ = currZ;
    this.collisionState.shaftAngle = this.shaftAngle;
    this.collisionState.isDiving = input.isDiving;

    const multiplier = input.isDiving ? DIVE_MULTIPLIER : NORMAL_MULTIPLIER;

    for (let i = 0; i < this.obstaclePool.rings.length; i += 1) {
      const ring = this.obstaclePool.rings[i];
      if (!ring.collider.active) {
        continue;
      }

      const result = evaluateRingCollision(this.collisionState, ring.collider);
      if (result.outcome === 'crash_solid') {
        this.triggerDeath('死因 · 撞击实体墙');
        return;
      }
      if (result.outcome === 'crash_amber') {
        this.triggerDeath('死因 · 未俯冲撞击琥珀脆板');
        return;
      }
      if (result.outcome === 'shatter_amber') {
        this.obstaclePool.shatterSector(ring, result.sectorIndex, this.shaftAngle, this.rng);
        this.combo += 1;
        this.comboDecayTimer = COMBO_DECAY_SECONDS;
        if (this.combo > this.maxCombo) {
          this.maxCombo = this.combo;
        }
        const comboScale = 1 + (this.combo - 1) * 0.25;
        const bonus = Math.round(AMBER_SHATTER_BASE_SCORE * DIVE_MULTIPLIER * comboScale);
        this.score += bonus;

        // 45ms Hit-Stop + 轻微相机抖动 + FOV 冲击 + 五声音阶连击音效
        this.hitstopRemaining = HITSTOP_SHATTER_SECONDS;
        this.fovPunch = Math.min(8, this.fovPunch + 4.8);
        this.trauma = Math.min(1, this.trauma + 0.34);
        this.audio.playShatter(this.combo);
        this.hud.triggerShatterFeedback(bonus, this.combo);
      }

      // 刚刚安全穿过障碍层切片后：检测擦边险过（Near Miss）与连击维持
      if (!ring.passed && currZ < ring.collider.z - ring.collider.halfThickness - 0.15) {
        ring.passed = true;

        const passAngle = computeRelativeAngle(
          PLAYER_WORLD_ANGLE,
          this.shaftAngle,
          ring.collider.spinAngle,
        );
        if (evaluateNearMiss(passAngle, ring.collider, NEAR_MISS_ANGLE_RAD)) {
          this.nearMissCount += 1;
          this.score += NEAR_MISS_BONUS_SCORE;
          this.trauma = Math.min(1, this.trauma + 0.14);
          this.audio.playNearMiss();
          this.hud.triggerNearMissFeedback(NEAR_MISS_BONUS_SCORE);
        }

        if (ring.hadIntactAmber && !ring.shatteredAnyAmber && this.combo > 0) {
          this.combo = 0;
          this.comboDecayTimer = 0;
        }
      }
    }

    // 5.5 连击衰减计时条（超时未继续破板则自动清零）
    if (this.combo > 0) {
      this.comboDecayTimer -= gameplayDelta;
      if (this.comboDecayTimer <= 0) {
        this.combo = 0;
        this.comboDecayTimer = 0;
      }
    }

    // 6. 持续下坠计分（俯冲时 5x 倍率）与最高分实时持久化
    this.score += dz * BASE_DEPTH_SCORE_RATE * multiplier;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.hud.saveBestScore(this.bestScore);
    }
  }

  private triggerDeath(reason: string): void {
    this.phase = 'dead';
    this.deathElapsed = 0;
    this.deathReason = reason;
    this.trauma = Math.min(1, this.trauma + 0.78);
    this.fovPunch = Math.min(9, this.fovPunch + 4);
    this.audio.playCrash();

    const finalScore = Math.floor(this.score);
    this.isNewRecord = finalScore > 0 && finalScore > this.runStartBestScore;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.hud.saveBestScore(this.bestScore);
    }

    this.hud.triggerCrashFeedback();
  }

  private syncCamera(realDelta: number): void {
    this.shakeClock += realDelta;
    this.trauma = Math.max(0, this.trauma - 1.75 * realDelta);
    this.fovPunch *= Math.exp(-realDelta / 0.16);
    if (this.fovPunch < 0.01) {
      this.fovPunch = 0;
    }

    const shake = this.trauma * this.trauma;
    const freq = this.shakeClock * 34;
    const shakeX = 0.4 * shake * pseudoNoise(freq, 1);
    const shakeY = 0.4 * shake * pseudoNoise(freq, 2);
    const shakeRoll = 0.075 * shake * pseudoNoise(freq, 3);

    this.camera.position.set(shakeX, -PLAYER_ORBIT_RADIUS + shakeY, this.playerZ);
    this.camera.lookAt(0, -PLAYER_ORBIT_RADIUS * 0.42, this.playerZ - 32);
    this.camera.rotation.z += this.cameraBank + shakeRoll;

    this.updateCameraProjection();

    this.playerLight.position.set(0, -1.2, this.playerZ - 4);
    this.diveLight.position.set(0, -PLAYER_ORBIT_RADIUS * 0.7, this.playerZ - 7);
    this.diveLight.intensity = this.diveBlend * 52;
  }

  private syncHud(realDelta: number, isDiving: boolean): void {
    const intScore = Math.floor(this.score);
    let recordStatus: RecordStatus = 'none';
    if (this.phase === 'playing' && this.runStartBestScore > 0) {
      if (intScore > this.runStartBestScore) {
        recordStatus = 'new';
      } else if (this.runStartBestScore >= 300 && intScore >= this.runStartBestScore * 0.82) {
        recordStatus = 'approaching';
      }
    }

    this.hudSnapshot.phase = this.phase;
    this.hudSnapshot.score = this.score;
    this.hudSnapshot.multiplier = isDiving ? DIVE_MULTIPLIER : NORMAL_MULTIPLIER;
    this.hudSnapshot.combo = this.combo;
    this.hudSnapshot.comboDecayRatio =
      this.combo > 0 ? Math.max(0, Math.min(1, this.comboDecayTimer / COMBO_DECAY_SECONDS)) : 0;
    this.hudSnapshot.maxCombo = this.maxCombo;
    this.hudSnapshot.bestScore = this.bestScore;
    this.hudSnapshot.isNewRecord = this.isNewRecord;
    this.hudSnapshot.recordStatus = recordStatus;
    this.hudSnapshot.depthMeters = Math.abs(this.playerZ);
    this.hudSnapshot.isDiving = isDiving;
    this.hudSnapshot.rotationActive =
      this.phase === 'playing' && this.runElapsed >= ROTATION_STAGE_SECONDS;
    this.hudSnapshot.canRestart =
      this.phase === 'dead' && this.deathElapsed >= RESTART_LOCKOUT_SECONDS;
    this.hudSnapshot.deathReason = this.deathReason;

    this.hud.sync(this.hudSnapshot, realDelta);
  }

  private exposeDiagnostics(): void {
    window.__SHAFT_DIVE__ = {
      phase: this.phase,
      fps: this.smoothedFps,
      playerZ: this.playerZ,
      shaftAngle: this.shaftAngle,
      score: 0,
      multiplier: NORMAL_MULTIPLIER,
      combo: 0,
      nearMissCount: 0,
      bestScore: this.bestScore,
      runElapsed: 0,
      isDiving: false,
      rotationActive: false,
      fov: this.camera.fov,
      pixelRatio: this.renderer.getPixelRatio(),
      drawCalls: 0,
      triangles: 0,
      assetsReady: false,
      concreteSource: 'loading',
      envSource: 'loading',
      loadedAudioCount: 0,
      bloomEnabled: this.postProcessing.isEnabled(),
      bloomAutoDegraded: this.postProcessing.isAutoDegraded(),
      start: () => this.startRun(false),
      restart: () => this.startRun(true),
      setBloomEnabled: (enabled: boolean) => this.postProcessing.setEnabled(enabled),
      forceRotationStage: () => {
        if (this.phase === 'playing') {
          this.runElapsed = Math.max(this.runElapsed, ROTATION_STAGE_SECONDS + 0.5);
        }
      },
    };
  }

  private updateDiagnosticsSnapshot(): void {
    const diag = window.__SHAFT_DIVE__;
    if (!diag) {
      return;
    }
    diag.phase = this.phase;
    diag.fps = Math.round(this.smoothedFps);
    diag.playerZ = Number(this.playerZ.toFixed(2));
    diag.shaftAngle = Number(this.shaftAngle.toFixed(3));
    diag.score = Math.floor(this.score);
    diag.multiplier = this.hudSnapshot.multiplier;
    diag.combo = this.combo;
    diag.nearMissCount = this.nearMissCount;
    diag.bestScore = Math.floor(this.bestScore);
    diag.runElapsed = Number(this.runElapsed.toFixed(2));
    diag.isDiving = this.hudSnapshot.isDiving;
    diag.rotationActive = this.hudSnapshot.rotationActive;
    diag.fov = Number(this.camera.fov.toFixed(1));
    diag.pixelRatio = this.renderer.getPixelRatio();
    diag.drawCalls = this.renderer.info.render.calls;
    diag.triangles = this.renderer.info.render.triangles;
    diag.assetsReady = this.assetsReady;
    diag.concreteSource = this.assetBundle?.concrete.source ?? 'loading';
    diag.envSource = this.assetBundle?.envSource ?? 'loading';
    diag.loadedAudioCount = this.assetBundle?.loadedAudioCount ?? 0;
    diag.bloomEnabled = this.postProcessing.isEnabled();
    diag.bloomAutoDegraded = this.postProcessing.isAutoDegraded();
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('orientationchange', this.boundResize);
    this.input.dispose();
    this.audio.dispose();
    this.shaftPool.dispose();
    this.obstaclePool.dispose();
    this.postProcessing.dispose();
    this.assetBundle?.dispose();
    this.renderer.dispose();
  }
}
