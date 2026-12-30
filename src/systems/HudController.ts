import { BEST_SCORE_STORAGE_KEY, type SensitivityPreset } from '../game/config';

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
 * - 死亡结算态自动淡出顶部常驻 HUD，避免与居中数据卡重复；
 * - 脆板穿刺与擦边得分跳字直接在 3D 角色正上方轻盈弹出，紧贴玩家视觉焦点。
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
  private readonly shatterPopEl: HTMLElement;
  private readonly nearMissEl: HTMLElement;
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
  private readonly startButtonEl: HTMLElement;
  private readonly sensWrapEl: HTMLElement;
  private readonly sensButtons: HTMLButtonElement[];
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

  constructor(sensitivityButtons: HTMLButtonElement[]) {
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
    this.shatterPopEl = this.mustGet('shatter-callout');
    this.nearMissEl = this.mustGet('near-miss-callout');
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
    this.startButtonEl = this.mustGet('start-button');
    this.sensWrapEl = this.mustGet('sensitivity-row');
    this.sensButtons = sensitivityButtons;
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

  /** 同步灵敏度三档高亮状态（PC 与触屏分别持久化）。 */
  public setSensitivityUI(preset: SensitivityPreset): void {
    for (const btn of this.sensButtons) {
      const active = btn.dataset.sens === preset;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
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

  public sync(state: HudSnapshot): void {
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
        this.startButtonEl.hidden = false;
        this.sensWrapEl.hidden = false;
        this.pauseActionsEl.hidden = true;
        this.retryButtonEl.hidden = true;
        this.overlayControlsEl.hidden = false;
      } else if (state.phase === 'paused') {
        this.readyHeroEl.hidden = true;
        this.pauseHeroEl.hidden = false;
        this.deadHeroEl.hidden = true;
        this.overlaySummaryEl.hidden = true;
        this.overlayReasonEl.hidden = true;
        this.startButtonEl.hidden = true;
        this.sensWrapEl.hidden = false;
        this.pauseActionsEl.hidden = false;
        this.retryButtonEl.hidden = true;
        this.overlayControlsEl.hidden = false;
      } else if (state.phase === 'dead') {
        this.readyHeroEl.hidden = true;
        this.pauseHeroEl.hidden = true;
        this.deadHeroEl.hidden = false;
        this.overlaySummaryEl.hidden = false;
        this.overlayReasonEl.hidden = false;
        this.startButtonEl.hidden = true;
        this.sensWrapEl.hidden = true;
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

  /** 在 3D 角色正上方轻盈弹出「+1,250 脆板穿刺」跳字，克制微闪不致过曝。 */
  public triggerShatterFeedback(bonusPoints: number, combo: number): void {
    this.shatterPopEl.textContent = `+${bonusPoints.toLocaleString('en-US')} 脆板穿刺${combo > 1 ? ` ×${combo}` : ''}`;

    if (typeof this.shatterPopEl.animate === 'function') {
      this.shatterPopEl.animate(
        [
          { opacity: 0, transform: 'translate(-50%, 10px) scale(0.9)' },
          { opacity: 1, transform: 'translate(-50%, -2px) scale(1.06)', offset: 0.2 },
          { opacity: 1, transform: 'translate(-50%, -14px) scale(1)', offset: 0.7 },
          { opacity: 0, transform: 'translate(-50%, -28px) scale(0.96)' },
        ],
        { duration: 680, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }

    if (typeof this.scoreEl.animate === 'function') {
      this.scoreEl.animate(
        [{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
        { duration: 140, easing: 'ease-out' },
      );
    }

    this.flashScreen('amber');
  }

  /** 在 3D 角色正上方轻盈弹出「+50 擦边」浮字。 */
  public triggerNearMissFeedback(bonusPoints: number): void {
    this.nearMissEl.textContent = `+${bonusPoints} 擦边`;
    if (typeof this.nearMissEl.animate === 'function') {
      this.nearMissEl.animate(
        [
          { opacity: 0, transform: 'translate(-50%, 12px) scale(0.92)' },
          { opacity: 1, transform: 'translate(-50%, 0px) scale(1.04)', offset: 0.18 },
          { opacity: 1, transform: 'translate(-50%, -10px) scale(1)', offset: 0.68 },
          { opacity: 0, transform: 'translate(-50%, -22px) scale(0.98)' },
        ],
        { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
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
      // 压低琥珀击碎闪光强度（0.11），杜绝连续破板时屏幕泛白遮挡视野
      const peak = kind === 'crash' ? 0.54 : kind === 'amber' ? 0.11 : 0.14;
      const duration = kind === 'crash' ? 180 : kind === 'amber' ? 95 : 110;
      this.flashOverlayEl.animate([{ opacity: peak }, { opacity: 0 }], {
        duration,
        easing: 'ease-out',
      });
    }
  }
}
