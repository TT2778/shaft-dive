import {
  SENSITIVITY_MULTIPLIERS,
  SENSITIVITY_PC_STORAGE_KEY,
  SENSITIVITY_TOUCH_STORAGE_KEY,
  SHORT_SIDE_DRAG_RADIANS,
  type SensitivityPreset,
} from '../game/config';

export interface InputFrame {
  /** 键盘转向意图：-1（左）、0、+1（右）。 */
  keyboardSteer: number;
  /** 当前 PC 键盘灵敏度倍率。 */
  pcSensitivityMultiplier: number;
  /** 本帧触屏或鼠标拖拽产生的深井旋转增量（弧度，短边归一化，消费后清零）。 */
  dragRotateDelta: number;
  /** 当前是否触发俯冲加速（DIVE）。 */
  isDiving: boolean;
}

export interface InputCallbacks {
  onPrimaryAction: () => void;
  onUserGesture: () => void;
  onPauseToggle: () => void;
  onResumeAction: () => void;
  onRestartAction: () => void;
  onSensitivityChange: (preset: SensitivityPreset, isTouchDevice: boolean) => void;
}

export interface InputElements {
  canvas: HTMLCanvasElement;
  diveButton: HTMLElement;
  startButton: HTMLElement;
  retryButton: HTMLElement;
  pauseButton: HTMLElement;
  resumeButton: HTMLElement;
  pauseRestartButton: HTMLElement;
  sensitivityButtons: HTMLButtonElement[];
}

function loadSensitivityPreset(key: string): SensitivityPreset {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'low' || raw === 'medium' || raw === 'high') {
      return raw;
    }
  } catch {
    // 忽略无痕模式
  }
  return 'medium';
}

function saveSensitivityPreset(key: string, preset: SensitivityPreset): void {
  try {
    window.localStorage.setItem(key, preset);
  } catch {
    // 忽略存储受限
  }
}

/**
 * PC（键鼠）与移动端（触屏）统一输入控制器。
 *
 * - 触屏滑动与鼠标拖拽均采用屏幕短边归一化映射：
 *     deltaAngle = (deltaX / min(innerWidth, innerHeight)) * Math.PI * 1.4 * sensMult
 *   确保手机竖屏、横屏和电脑窄窗的手感完全一致。
 * - PC 端与触屏端分别使用 localStorage 记忆三档灵敏度偏好（低 / 中 / 高）。
 */
export class InputController {
  private readonly els: InputElements;
  private readonly callbacks: InputCallbacks;

  private leftHeld = false;
  private rightHeld = false;
  private spaceHeld = false;
  private mouseLeftHeld = false;
  private mouseLastX: number | null = null;

  private isTouchPreferred: boolean;
  private pcSensitivity: SensitivityPreset;
  private touchSensitivity: SensitivityPreset;

  private readonly canvasTouches = new Map<number, number>();
  private readonly diveButtonPointers = new Set<number>();
  private pendingDragDeltaRad = 0;

  private readonly boundKeyDown: (e: KeyboardEvent) => void;
  private readonly boundKeyUp: (e: KeyboardEvent) => void;
  private readonly boundCanvasPointerDown: (e: PointerEvent) => void;
  private readonly boundCanvasPointerMove: (e: PointerEvent) => void;
  private readonly boundCanvasPointerUp: (e: PointerEvent) => void;
  private readonly boundDivePointerDown: (e: PointerEvent) => void;
  private readonly boundDivePointerUp: (e: PointerEvent) => void;
  private readonly boundStartPointerDown: (e: PointerEvent) => void;
  private readonly boundRetryPointerDown: (e: PointerEvent) => void;
  private readonly boundPausePointerDown: (e: PointerEvent) => void;
  private readonly boundResumePointerDown: (e: PointerEvent) => void;
  private readonly boundPauseRestartPointerDown: (e: PointerEvent) => void;
  private readonly boundSensHandlers: Array<{ btn: HTMLButtonElement; fn: (e: PointerEvent) => void }> = [];
  private readonly boundContextMenu: (e: Event) => void;
  private readonly boundResetAll: () => void;
  private readonly boundVisibilityChange: () => void;

  constructor(els: InputElements, callbacks: InputCallbacks) {
    this.els = els;
    this.callbacks = callbacks;

    this.isTouchPreferred =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: none) and (pointer: coarse)').matches;

    this.pcSensitivity = loadSensitivityPreset(SENSITIVITY_PC_STORAGE_KEY);
    this.touchSensitivity = loadSensitivityPreset(SENSITIVITY_TOUCH_STORAGE_KEY);

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundCanvasPointerDown = this.handleCanvasPointerDown.bind(this);
    this.boundCanvasPointerMove = this.handleCanvasPointerMove.bind(this);
    this.boundCanvasPointerUp = this.handleCanvasPointerUp.bind(this);
    this.boundDivePointerDown = this.handleDivePointerDown.bind(this);
    this.boundDivePointerUp = this.handleDivePointerUp.bind(this);
    this.boundStartPointerDown = this.handleStartPointerDown.bind(this);
    this.boundRetryPointerDown = this.handleRetryPointerDown.bind(this);
    this.boundPausePointerDown = this.handlePausePointerDown.bind(this);
    this.boundResumePointerDown = this.handleResumePointerDown.bind(this);
    this.boundPauseRestartPointerDown = this.handlePauseRestartPointerDown.bind(this);
    this.boundContextMenu = (e: Event) => e.preventDefault();
    this.boundResetAll = this.clearAllInputs.bind(this);
    this.boundVisibilityChange = () => {
      if (document.hidden) {
        this.clearAllInputs();
      }
    };

    this.attach();
    this.callbacks.onSensitivityChange(this.getActiveSensitivity(), this.isTouchPreferred);
  }

  public getActiveSensitivity(): SensitivityPreset {
    return this.isTouchPreferred ? this.touchSensitivity : this.pcSensitivity;
  }

  private setActiveSensitivity(preset: SensitivityPreset): void {
    if (this.isTouchPreferred) {
      this.touchSensitivity = preset;
      saveSensitivityPreset(SENSITIVITY_TOUCH_STORAGE_KEY, preset);
    } else {
      this.pcSensitivity = preset;
      saveSensitivityPreset(SENSITIVITY_PC_STORAGE_KEY, preset);
    }
    this.callbacks.onSensitivityChange(preset, this.isTouchPreferred);
  }

  private switchDeviceMode(isTouch: boolean): void {
    if (this.isTouchPreferred === isTouch) return;
    this.isTouchPreferred = isTouch;
    this.callbacks.onSensitivityChange(this.getActiveSensitivity(), this.isTouchPreferred);
  }

  private attach(): void {
    const {
      canvas,
      diveButton,
      startButton,
      retryButton,
      pauseButton,
      resumeButton,
      pauseRestartButton,
      sensitivityButtons,
    } = this.els;

    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundResetAll);
    document.addEventListener('visibilitychange', this.boundVisibilityChange);

    canvas.addEventListener('pointerdown', this.boundCanvasPointerDown);
    canvas.addEventListener('pointermove', this.boundCanvasPointerMove);
    canvas.addEventListener('pointerup', this.boundCanvasPointerUp);
    canvas.addEventListener('pointercancel', this.boundCanvasPointerUp);
    canvas.addEventListener('lostpointercapture', this.boundCanvasPointerUp);
    canvas.addEventListener('contextmenu', this.boundContextMenu);

    diveButton.addEventListener('pointerdown', this.boundDivePointerDown);
    diveButton.addEventListener('pointerup', this.boundDivePointerUp);
    diveButton.addEventListener('pointercancel', this.boundDivePointerUp);
    diveButton.addEventListener('lostpointercapture', this.boundDivePointerUp);
    diveButton.addEventListener('contextmenu', this.boundContextMenu);

    startButton.addEventListener('pointerdown', this.boundStartPointerDown);
    retryButton.addEventListener('pointerdown', this.boundRetryPointerDown);
    retryButton.addEventListener('contextmenu', this.boundContextMenu);

    pauseButton.addEventListener('pointerdown', this.boundPausePointerDown);
    resumeButton.addEventListener('pointerdown', this.boundResumePointerDown);
    pauseRestartButton.addEventListener('pointerdown', this.boundPauseRestartPointerDown);

    for (const btn of sensitivityButtons) {
      const fn = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.switchDeviceMode(e.pointerType !== 'mouse');
        this.callbacks.onUserGesture();
        const val = btn.dataset.sens;
        if (val === 'low' || val === 'medium' || val === 'high') {
          this.setActiveSensitivity(val);
        }
      };
      btn.addEventListener('pointerdown', fn);
      this.boundSensHandlers.push({ btn, fn });
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'KeyA' ||
      code === 'KeyD' ||
      code === 'Escape' ||
      code === 'KeyP'
    ) {
      e.preventDefault();
    }

    this.switchDeviceMode(false);
    this.callbacks.onUserGesture();

    if ((code === 'Escape' || code === 'KeyP') && !e.repeat) {
      this.callbacks.onPauseToggle();
      return;
    }

    if (code === 'KeyA' || code === 'ArrowLeft') {
      this.leftHeld = true;
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      this.rightHeld = true;
    } else if (code === 'Space') {
      if (!e.repeat && !this.spaceHeld) {
        this.callbacks.onPrimaryAction();
      }
      this.spaceHeld = true;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    const code = e.code;
    if (code === 'KeyA' || code === 'ArrowLeft') {
      this.leftHeld = false;
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      this.rightHeld = false;
    } else if (code === 'Space') {
      this.spaceHeld = false;
    }
  }

  private handleCanvasPointerDown(e: PointerEvent): void {
    this.callbacks.onUserGesture();

    if (e.pointerType === 'mouse') {
      this.switchDeviceMode(false);
      if (e.button === 0) {
        this.mouseLeftHeld = true;
        this.mouseLastX = e.clientX;
        this.callbacks.onPrimaryAction();
        try {
          this.els.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 忽略合成事件异常
        }
      }
      return;
    }

    this.switchDeviceMode(true);
    e.preventDefault();
    const wasEmpty = this.canvasTouches.size === 0;
    this.canvasTouches.set(e.pointerId, e.clientX);
    if (wasEmpty) {
      this.callbacks.onPrimaryAction();
    }
    try {
      this.els.canvas.setPointerCapture(e.pointerId);
    } catch {
      // 忽略 capture 异常
    }
  }

  private handleCanvasPointerMove(e: PointerEvent): void {
    const shortSide = Math.max(240, Math.min(window.innerWidth, window.innerHeight));

    if (e.pointerType === 'mouse') {
      if (!this.mouseLeftHeld || this.mouseLastX === null) return;
      const dx = e.clientX - this.mouseLastX;
      this.mouseLastX = e.clientX;
      const mult = SENSITIVITY_MULTIPLIERS[this.pcSensitivity];
      this.pendingDragDeltaRad += (dx / shortSide) * SHORT_SIDE_DRAG_RADIANS * mult;
      return;
    }

    const prevX = this.canvasTouches.get(e.pointerId);
    if (prevX === undefined) {
      return;
    }
    const dx = e.clientX - prevX;
    this.canvasTouches.set(e.pointerId, e.clientX);

    const activeCount = Math.max(1, this.canvasTouches.size);
    const mult = SENSITIVITY_MULTIPLIERS[this.touchSensitivity];
    this.pendingDragDeltaRad += ((dx / shortSide) * SHORT_SIDE_DRAG_RADIANS * mult) / activeCount;
  }

  private handleCanvasPointerUp(e: PointerEvent): void {
    if (e.pointerType === 'mouse') {
      if (e.button === 0 || !e.buttons) {
        this.mouseLeftHeld = false;
        this.mouseLastX = null;
      }
      return;
    }
    this.canvasTouches.delete(e.pointerId);
  }

  private handleDivePointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.switchDeviceMode(e.pointerType !== 'mouse');
    this.callbacks.onUserGesture();
    this.diveButtonPointers.add(e.pointerId);
    this.callbacks.onPrimaryAction();
    try {
      this.els.diveButton.setPointerCapture(e.pointerId);
    } catch {
      // 忽略 capture 异常
    }
  }

  private handleDivePointerUp(e: PointerEvent): void {
    e.stopPropagation();
    this.diveButtonPointers.delete(e.pointerId);
  }

  private handleStartPointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.switchDeviceMode(e.pointerType !== 'mouse');
    this.callbacks.onUserGesture();
    this.callbacks.onPrimaryAction();
  }

  private handleRetryPointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.switchDeviceMode(e.pointerType !== 'mouse');
    this.callbacks.onUserGesture();
    this.callbacks.onPrimaryAction();
  }

  private handlePausePointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onUserGesture();
    this.callbacks.onPauseToggle();
  }

  private handleResumePointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onUserGesture();
    this.callbacks.onResumeAction();
  }

  private handlePauseRestartPointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
    this.callbacks.onUserGesture();
    this.callbacks.onRestartAction();
  }

  public clearAllInputs(): void {
    this.leftHeld = false;
    this.rightHeld = false;
    this.spaceHeld = false;
    this.mouseLeftHeld = false;
    this.mouseLastX = null;
    this.canvasTouches.clear();
    this.diveButtonPointers.clear();
    this.pendingDragDeltaRad = 0;
  }

  public sample(out: InputFrame): InputFrame {
    const steer = (this.rightHeld ? 1 : 0) - (this.leftHeld ? 1 : 0);
    out.keyboardSteer = steer;
    out.pcSensitivityMultiplier = SENSITIVITY_MULTIPLIERS[this.pcSensitivity];
    out.dragRotateDelta = this.pendingDragDeltaRad;
    this.pendingDragDeltaRad = 0;

    out.isDiving =
      this.spaceHeld ||
      this.mouseLeftHeld ||
      this.canvasTouches.size >= 2 ||
      this.diveButtonPointers.size > 0;

    return out;
  }

  public dispose(): void {
    const {
      canvas,
      diveButton,
      startButton,
      retryButton,
      pauseButton,
      resumeButton,
      pauseRestartButton,
    } = this.els;

    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundResetAll);
    document.removeEventListener('visibilitychange', this.boundVisibilityChange);

    canvas.removeEventListener('pointerdown', this.boundCanvasPointerDown);
    canvas.removeEventListener('pointermove', this.boundCanvasPointerMove);
    canvas.removeEventListener('pointerup', this.boundCanvasPointerUp);
    canvas.removeEventListener('pointercancel', this.boundCanvasPointerUp);
    canvas.removeEventListener('lostpointercapture', this.boundCanvasPointerUp);
    canvas.removeEventListener('contextmenu', this.boundContextMenu);

    diveButton.removeEventListener('pointerdown', this.boundDivePointerDown);
    diveButton.removeEventListener('pointerup', this.boundDivePointerUp);
    diveButton.removeEventListener('pointercancel', this.boundDivePointerUp);
    diveButton.removeEventListener('lostpointercapture', this.boundDivePointerUp);
    diveButton.removeEventListener('contextmenu', this.boundContextMenu);

    startButton.removeEventListener('pointerdown', this.boundStartPointerDown);
    retryButton.removeEventListener('pointerdown', this.boundRetryPointerDown);
    retryButton.removeEventListener('contextmenu', this.boundContextMenu);

    pauseButton.removeEventListener('pointerdown', this.boundPausePointerDown);
    resumeButton.removeEventListener('pointerdown', this.boundResumePointerDown);
    pauseRestartButton.removeEventListener('pointerdown', this.boundPauseRestartPointerDown);

    for (const item of this.boundSensHandlers) {
      item.btn.removeEventListener('pointerdown', item.fn);
    }
  }
}
