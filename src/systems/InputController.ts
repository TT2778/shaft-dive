import { TOUCH_DRAG_SENSITIVITY } from '../game/config';

export interface InputFrame {
  /** 键盘转向意图：-1（左）、0、+1（右）。 */
  keyboardSteer: number;
  /** 本帧单指水平滑动产生的深井旋转增量（弧度，消费后清零）。 */
  touchRotateDelta: number;
  /** 当前是否触发俯冲加速（DIVE）。 */
  isDiving: boolean;
}

export interface InputCallbacks {
  onPrimaryAction: () => void;
  onUserGesture: () => void;
  onPauseToggle: () => void;
  onResumeAction: () => void;
  onRestartAction: () => void;
}

export interface InputElements {
  canvas: HTMLCanvasElement;
  diveButton: HTMLElement;
  retryButton: HTMLElement;
  pauseButton: HTMLElement;
  resumeButton: HTMLElement;
  pauseRestartButton: HTMLElement;
}

/**
 * PC（键鼠）与移动端（触屏）统一输入控制器。
 *
 * PC 端：
 * - A/D 或左右方向键平滑旋转深井
 * - 按住 Space 或鼠标左键触发俯冲（DIVE）
 * - Esc / P 切换暂停
 *
 * 手机触屏：
 * - 单指左右滑动跟手旋转深井
 * - 双指按屏或按住右下角半透明「俯冲」触控区触发俯冲
 */
export class InputController {
  private readonly els: InputElements;
  private readonly callbacks: InputCallbacks;

  private leftHeld = false;
  private rightHeld = false;
  private spaceHeld = false;
  private mouseLeftHeld = false;

  private readonly canvasTouches = new Map<number, number>();
  private readonly diveButtonPointers = new Set<number>();
  private pendingTouchDeltaRad = 0;

  private readonly boundKeyDown: (e: KeyboardEvent) => void;
  private readonly boundKeyUp: (e: KeyboardEvent) => void;
  private readonly boundCanvasPointerDown: (e: PointerEvent) => void;
  private readonly boundCanvasPointerMove: (e: PointerEvent) => void;
  private readonly boundCanvasPointerUp: (e: PointerEvent) => void;
  private readonly boundDivePointerDown: (e: PointerEvent) => void;
  private readonly boundDivePointerUp: (e: PointerEvent) => void;
  private readonly boundRetryPointerDown: (e: PointerEvent) => void;
  private readonly boundPausePointerDown: (e: PointerEvent) => void;
  private readonly boundResumePointerDown: (e: PointerEvent) => void;
  private readonly boundPauseRestartPointerDown: (e: PointerEvent) => void;
  private readonly boundContextMenu: (e: Event) => void;
  private readonly boundResetAll: () => void;
  private readonly boundVisibilityChange: () => void;

  constructor(els: InputElements, callbacks: InputCallbacks) {
    this.els = els;
    this.callbacks = callbacks;

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundCanvasPointerDown = this.handleCanvasPointerDown.bind(this);
    this.boundCanvasPointerMove = this.handleCanvasPointerMove.bind(this);
    this.boundCanvasPointerUp = this.handleCanvasPointerUp.bind(this);
    this.boundDivePointerDown = this.handleDivePointerDown.bind(this);
    this.boundDivePointerUp = this.handleDivePointerUp.bind(this);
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
  }

  private attach(): void {
    const { canvas, diveButton, retryButton, pauseButton, resumeButton, pauseRestartButton } =
      this.els;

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

    retryButton.addEventListener('pointerdown', this.boundRetryPointerDown);
    retryButton.addEventListener('contextmenu', this.boundContextMenu);

    pauseButton.addEventListener('pointerdown', this.boundPausePointerDown);
    resumeButton.addEventListener('pointerdown', this.boundResumePointerDown);
    pauseRestartButton.addEventListener('pointerdown', this.boundPauseRestartPointerDown);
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
      // 显式忽略长按重复事件，并仅在初次按下时触发主交互，防止俯冲撞墙误跳过结算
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
      if (e.button === 0) {
        this.mouseLeftHeld = true;
        this.callbacks.onPrimaryAction();
        try {
          this.els.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 忽略合成事件异常
        }
      }
      return;
    }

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
    if (e.pointerType === 'mouse') {
      return;
    }
    const prevX = this.canvasTouches.get(e.pointerId);
    if (prevX === undefined) {
      return;
    }
    const dx = e.clientX - prevX;
    this.canvasTouches.set(e.pointerId, e.clientX);

    const activeCount = Math.max(1, this.canvasTouches.size);
    this.pendingTouchDeltaRad += (dx * TOUCH_DRAG_SENSITIVITY) / activeCount;
  }

  private handleCanvasPointerUp(e: PointerEvent): void {
    if (e.pointerType === 'mouse') {
      if (e.button === 0 || !e.buttons) {
        this.mouseLeftHeld = false;
      }
      return;
    }
    this.canvasTouches.delete(e.pointerId);
  }

  private handleDivePointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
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

  private handleRetryPointerDown(e: PointerEvent): void {
    e.preventDefault();
    e.stopPropagation();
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
    this.canvasTouches.clear();
    this.diveButtonPointers.clear();
    this.pendingTouchDeltaRad = 0;
  }

  public sample(out: InputFrame): InputFrame {
    const steer = (this.rightHeld ? 1 : 0) - (this.leftHeld ? 1 : 0);
    out.keyboardSteer = steer;
    out.touchRotateDelta = this.pendingTouchDeltaRad;
    this.pendingTouchDeltaRad = 0;

    out.isDiving =
      this.spaceHeld ||
      this.mouseLeftHeld ||
      this.canvasTouches.size >= 2 ||
      this.diveButtonPointers.size > 0;

    return out;
  }

  public dispose(): void {
    const { canvas, diveButton, retryButton, pauseButton, resumeButton, pauseRestartButton } =
      this.els;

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

    retryButton.removeEventListener('pointerdown', this.boundRetryPointerDown);
    retryButton.removeEventListener('contextmenu', this.boundContextMenu);

    pauseButton.removeEventListener('pointerdown', this.boundPausePointerDown);
    resumeButton.removeEventListener('pointerdown', this.boundResumePointerDown);
    pauseRestartButton.removeEventListener('pointerdown', this.boundPauseRestartPointerDown);
  }
}
