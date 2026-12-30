import { BEST_SCORE_STORAGE_KEY } from '../game/config';

export type GamePhase = 'ready' | 'playing' | 'paused' | 'dead';
export type RecordStatus = 'none' | 'approaching' | 'new';

export interface HudSnapshot {
  phase: GamePhase;
  score: number;
  multiplier: number;
  combo: number;
  comboDecayRatio: number; // 0..1
  maxCombo: number;
  bestScore: number;
  isNewRecord: boolean;
  recordStatus: RecordStatus;
  depthMeters: number;
  isDiving: boolean;
  rotationActive: boolean;
  canRestart: boolean;
  deathReason: string;
}

/**
 * 全中文化极简机能风去框化 HUD 与死亡演出控制器。
 * 采用差量 DOM 更新与 GPU Transform 动效，确保 60FPS 零抖动。
 */
export class HudController {
  private readonly appEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly multEl: HTMLElement;
  private readonly comboWrapEl: HTMLElement;
  private readonly comboValueEl: HTMLElement;
  private readonly comboBarFillEl: HTMLElement;
  private readonly bestEl: HTMLElement;
  private readonly recordFlagEl: HTMLElement;
  private readonly depthEl: HTMLElement;
  private readonly depthTicksEl: HTMLElement;
  private readonly pauseButtonEl: HTMLElement;
  private readonly kineticBadgeEl: HTMLElement;
  private readonly eventToastEl: HTMLElement;
  private readonly nearMissEl: HTMLElement;
  private readonly reticleEl: HTMLElement;
  private readonly flashOverlayEl: HTMLElement;
  private readonly overlayBackdropEl: HTMLElement;
  private readonly overlayEl: HTMLElement;
  private readonly overlayCardEl: HTMLElement;
  private readonly readyHeroEl: HTMLElement;
  private readonly pauseHeroEl: HTMLElement;
  private readonly deadHeroEl: HTMLElement;
  private readonly overlaySummaryEl: HTMLElement;
  private readonly summaryScoreEl: HTMLElement;
  private readonly summaryRecordBadgeEl: HTMLElement;
  private readonly summaryBestRefEl: HTMLElement;
  private readonly summaryComboEl: HTMLElement;
  private readonly summaryDepthEl: HTMLElement;
  private readonly overlayReasonEl: HTMLElement;
  private readonly overlayPromptEl: HTMLElement;
  private readonly pauseActionsEl: HTMLElement;
  private readonly retryButtonEl: HTMLButtonElement;
  private readonly retryButtonSubEl: HTMLElement;
  private readonly overlayControlsEl: HTMLElement;
  private readonly diveButtonEl: HTMLElement;
  private readonly loaderEl: HTMLElement;
  private readonly loaderFillEl: HTMLElement;
  private readonly loaderTextEl: HTMLElement;

  private lastScore = -1;
  private lastMult = -1;
  private lastCombo = -1;
  private lastBest = -1;
  private lastDepth = -1;
  private lastRecordStatus: RecordStatus | null = null;
  private lastPhase: GamePhase | null = null;
  private lastDiving = false;
  private lastRotationActive = false;
  private lastCanRestart = false;
  private toastTimer = 0;

  constructor() {
    this.appEl = this.mustGet('app');
    this.scoreEl = this.mustGet('hud-score');
    this.multEl = this.mustGet('hud-mult');
    this.comboWrapEl = this.mustGet('hud-combo-wrap');
    this.comboValueEl = this.mustGet('hud-combo-value');
    this.comboBarFillEl = this.mustGet('hud-combo-bar-fill');
    this.bestEl = this.mustGet('hud-best');
    this.recordFlagEl = this.mustGet('hud-record-flag');
    this.depthEl = this.mustGet('hud-depth');
    this.depthTicksEl = this.mustGet('hud-depth-ticks');
    this.pauseButtonEl = this.mustGet('pause-button');
    this.kineticBadgeEl = this.mustGet('kinetic-badge');
    this.eventToastEl = this.mustGet('event-toast');
    this.nearMissEl = this.mustGet('near-miss-callout');
    this.reticleEl = this.mustGet('reticle');
    this.flashOverlayEl = this.mustGet('flash-overlay');
    this.overlayBackdropEl = this.mustGet('overlay-backdrop');
    this.overlayEl = this.mustGet('overlay');
    this.overlayCardEl = this.mustGet('overlay-card');
    this.readyHeroEl = this.mustGet('ready-hero');
    this.pauseHeroEl = this.mustGet('pause-hero');
    this.deadHeroEl = this.mustGet('dead-hero');
    this.overlaySummaryEl = this.mustGet('overlay-summary');
    this.summaryScoreEl = this.mustGet('summary-score');
    this.summaryRecordBadgeEl = this.mustGet('summary-record-badge');
    this.summaryBestRefEl = this.mustGet('summary-best-ref');
    this.summaryComboEl = this.mustGet('summary-combo');
    this.summaryDepthEl = this.mustGet('summary-depth');
    this.overlayReasonEl = this.mustGet('overlay-reason');
    this.overlayPromptEl = this.mustGet('overlay-prompt');
    this.pauseActionsEl = this.mustGet('pause-actions');
    this.retryButtonEl = this.mustGet('retry-button') as HTMLButtonElement;
    this.retryButtonSubEl = this.mustGet('retry-button-sub');
    this.overlayControlsEl = this.mustGet('overlay-controls');
    this.diveButtonEl = this.mustGet('dive-button');
    this.loaderEl = this.mustGet('asset-loader');
    this.loaderFillEl = this.mustGet('asset-loader-fill');
    this.loaderTextEl = this.mustGet('asset-loader-text');
  }

  private mustGet(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) {
      throw new Error(`Missing required HUD element #${id}`);
    }
    return el;
  }

  /** 更新极简中文资源加载进度条，加载完毕自动淡出。 */
  public setLoadProgress(progress: number, label: string): void {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    this.loaderFillEl.style.transform = `scaleX(${pct / 100})`;
    this.loaderTextEl.textContent = pct >= 100 ? '资源就绪 · 100%' : `${label} · ${pct}%`;
    if (pct >= 100) {
      this.loaderEl.classList.add('is-done');
    } else {
      this.loaderEl.classList.remove('is-done');
    }
  }

  public loadBestScore(): number {
    try {
      const raw = window.localStorage.getItem(BEST_SCORE_STORAGE_KEY);
      if (!raw) return 0;
      const parsed = Number.parseInt(raw, 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  }

  public saveBestScore(best: number): void {
    try {
      window.localStorage.setItem(BEST_SCORE_STORAGE_KEY, String(Math.floor(best)));
    } catch {
      // 忽略无痕模式或存储受限错误
    }
  }

  public sync(state: HudSnapshot, realDelta: number): void {
    const intScore = Math.floor(state.score);
    const intBest = Math.floor(state.bestScore);
    const intDepth = Math.floor(state.depthMeters);

    if (intScore !== this.lastScore) {
      this.lastScore = intScore;
      this.scoreEl.textContent = intScore.toLocaleString('en-US');
    }

    if (state.multiplier !== this.lastMult) {
      const escalated = state.multiplier > this.lastMult && state.multiplier > 1;
      this.lastMult = state.multiplier;
      const isDiveMult = state.multiplier > 1;
      this.multEl.textContent = isDiveMult ? `俯冲 ${state.multiplier}x` : '1x';
      this.multEl.classList.toggle('is-dive', isDiveMult);

      if (escalated && typeof this.multEl.animate === 'function') {
        this.multEl.animate(
          [
            { transform: 'scale(0.88)' },
            { transform: 'scale(1.18)', offset: 0.45 },
            { transform: 'scale(1)' },
          ],
          { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
    }

    // 连击为 0 时直接隐藏不占位；>= 1 时弹出「×N 连击」并伴随缩放回弹 + 衰减细条
    if (state.combo !== this.lastCombo) {
      const gained = state.combo > this.lastCombo && state.combo > 0;
      this.lastCombo = state.combo;
      if (state.combo <= 0) {
        this.comboWrapEl.hidden = true;
      } else {
        this.comboWrapEl.hidden = false;
        this.comboValueEl.textContent = `×${state.combo}`;
        if (gained && typeof this.comboWrapEl.animate === 'function') {
          this.comboWrapEl.animate(
            [
              { transform: 'translateX(-8px) scale(0.88)', opacity: 0.6 },
              { transform: 'translateX(2px) scale(1.14)', opacity: 1, offset: 0.42 },
              { transform: 'translateX(0) scale(1)', opacity: 1 },
            ],
            { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          );
        }
      }
    }

    if (state.combo > 0) {
      const ratio = Math.max(0, Math.min(1, state.comboDecayRatio));
      this.comboBarFillEl.style.transform = `scaleX(${ratio.toFixed(3)})`;
    }

    if (intBest !== this.lastBest) {
      this.lastBest = intBest;
      this.bestEl.textContent = intBest.toLocaleString('en-US');
    }

    if (intDepth !== this.lastDepth) {
      this.lastDepth = intDepth;
      this.depthEl.textContent = `${intDepth}m`;
      // 微刻度尺随下坠深度平滑循环滚动，强化机能仪表纵深感
      const tickShift = (state.depthMeters * 1.4) % 10;
      this.depthTicksEl.style.backgroundPosition = `0 ${tickShift.toFixed(1)}px`;
    }

    if (state.recordStatus !== this.lastRecordStatus) {
      this.lastRecordStatus = state.recordStatus;
      if (state.recordStatus === 'new') {
        this.recordFlagEl.hidden = false;
        this.recordFlagEl.textContent = '新纪录';
        this.recordFlagEl.dataset.level = 'new';
      } else if (state.recordStatus === 'approaching') {
        this.recordFlagEl.hidden = false;
        this.recordFlagEl.textContent = '即将破纪录';
        this.recordFlagEl.dataset.level = 'approaching';
      } else {
        this.recordFlagEl.hidden = true;
      }
    }

    if (state.isDiving !== this.lastDiving) {
      this.lastDiving = state.isDiving;
      this.reticleEl.classList.toggle('is-dive', state.isDiving);
      this.diveButtonEl.classList.toggle('is-active', state.isDiving);
    }

    if (state.rotationActive !== this.lastRotationActive) {
      this.lastRotationActive = state.rotationActive;
      this.kineticBadgeEl.hidden = !state.rotationActive;
    }

    const phaseChanged = state.phase !== this.lastPhase;
    if (phaseChanged || state.canRestart !== this.lastCanRestart) {
      this.lastPhase = state.phase;
      this.lastCanRestart = state.canRestart;

      this.appEl.dataset.phase = state.phase;
      this.overlayEl.dataset.state = state.phase;
      this.overlayBackdropEl.dataset.state = state.phase;
      this.pauseButtonEl.hidden = state.phase !== 'playing';

      if (state.phase === 'ready') {
        this.readyHeroEl.hidden = false;
        this.pauseHeroEl.hidden = true;
        this.deadHeroEl.hidden = true;
        this.deadHeroEl.classList.remove('is-dripping');
        this.overlaySummaryEl.hidden = true;
        this.overlayReasonEl.hidden = true;
        this.overlayPromptEl.hidden = false;
        this.pauseActionsEl.hidden = true;
        this.retryButtonEl.hidden = true;
        this.overlayControlsEl.hidden = false;
      } else if (state.phase === 'paused') {
        this.readyHeroEl.hidden = true;
        this.pauseHeroEl.hidden = false;
        this.deadHeroEl.hidden = true;
        this.overlaySummaryEl.hidden = true;
        this.overlayReasonEl.hidden = true;
        this.overlayPromptEl.hidden = true;
        this.pauseActionsEl.hidden = false;
        this.retryButtonEl.hidden = true;
        this.overlayControlsEl.hidden = false;
      } else if (state.phase === 'dead') {
        this.readyHeroEl.hidden = true;
        this.pauseHeroEl.hidden = true;
        this.deadHeroEl.hidden = false;
        this.overlaySummaryEl.hidden = false;
        this.overlayReasonEl.hidden = false;
        this.overlayPromptEl.hidden = true;
        this.pauseActionsEl.hidden = true;
        this.retryButtonEl.hidden = false;
        this.overlayControlsEl.hidden = true;

        this.summaryScoreEl.textContent = intScore.toLocaleString('en-US');
        this.summaryComboEl.textContent = String(state.maxCombo);
        this.summaryDepthEl.textContent = `${intDepth}m`;
        this.overlayReasonEl.textContent = state.deathReason;

        if (state.isNewRecord) {
          this.summaryRecordBadgeEl.hidden = false;
          this.summaryBestRefEl.hidden = true;
        } else {
          this.summaryRecordBadgeEl.hidden = true;
          this.summaryBestRefEl.hidden = false;
          this.summaryBestRefEl.textContent = `最高 ${intBest.toLocaleString('en-US')}`;
        }

        this.retryButtonEl.disabled = !state.canRestart;
        this.retryButtonEl.classList.toggle('is-ready', state.canRestart);
        this.retryButtonSubEl.textContent = state.canRestart ? '空格 / 轻触' : '...';

        if (phaseChanged) {
          this.playDeathEntrance();
        }
      } else {
        this.deadHeroEl.classList.remove('is-dripping');
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= realDelta;
      if (this.toastTimer <= 0) {
        this.eventToastEl.classList.remove('is-visible');
      }
    }
  }

  private playDeathEntrance(): void {
    this.deadHeroEl.classList.remove('is-dripping');
    void this.deadHeroEl.offsetWidth;
    this.deadHeroEl.classList.add('is-dripping');

    if (typeof this.deadHeroEl.animate === 'function') {
      this.deadHeroEl.animate(
        [
          { transform: 'scale(1.25)', opacity: 0.4 },
          { transform: 'scale(0.98)', opacity: 1, offset: 0.65 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        {
          duration: 240,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        },
      );
    }

    if (typeof this.overlayCardEl.animate === 'function') {
      this.overlayCardEl.animate(
        [
          { transform: 'translate3d(-5px, 3px, 0)' },
          { transform: 'translate3d(5px, -3px, 0)', offset: 0.25 },
          { transform: 'translate3d(-3px, -2px, 0)', offset: 0.5 },
          { transform: 'translate3d(2px, 1px, 0)', offset: 0.75 },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: 220,
          easing: 'ease-out',
        },
      );
    }
  }

  /** 触发琥珀击碎反馈：中文短提示 + 得分弹跳 + 琥珀边缘闪光。 */
  public triggerShatterFeedback(bonusPoints: number, combo: number): void {
    this.eventToastEl.textContent = `+${bonusPoints.toLocaleString('en-US')} 击碎 · ×${combo} 连击`;
    this.eventToastEl.classList.add('is-visible');
    this.toastTimer = 0.76;

    if (typeof this.scoreEl.animate === 'function') {
      this.scoreEl.animate(
        [{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
        { duration: 140, easing: 'ease-out' },
      );
    }

    this.flashScreen('amber');
  }

  /** 触发擦边险过反馈：极简中文「+50 险过」浮字 + 朱红边缘闪光。 */
  public triggerNearMissFeedback(bonusPoints: number): void {
    this.nearMissEl.textContent = `+${bonusPoints} 险过`;
    if (typeof this.nearMissEl.animate === 'function') {
      this.nearMissEl.animate(
        [
          { opacity: 0, transform: 'translate(-50%, 10px) scale(0.92)' },
          { opacity: 1, transform: 'translate(-50%, -2px) scale(1.04)', offset: 0.18 },
          { opacity: 1, transform: 'translate(-50%, -10px) scale(1)', offset: 0.65 },
          { opacity: 0, transform: 'translate(-50%, -22px) scale(0.98)' },
        ],
        { duration: 640, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
    this.flashScreen('close');
  }

  public triggerCrashFeedback(): void {
    this.flashScreen('crash');
  }

  private flashScreen(kind: 'amber' | 'close' | 'crash'): void {
    this.flashOverlayEl.dataset.kind = kind;
    if (typeof this.flashOverlayEl.animate === 'function') {
      const peak = kind === 'crash' ? 0.62 : kind === 'amber' ? 0.25 : 0.16;
      const duration = kind === 'crash' ? 190 : kind === 'amber' ? 140 : 120;
      this.flashOverlayEl.animate([{ opacity: peak }, { opacity: 0 }], {
        duration,
        easing: 'ease-out',
      });
    }
  }
}
