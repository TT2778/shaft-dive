import type { SfxKey } from '../assets/AssetBundle';

/** C 大调五声音阶半音偏移（跨两个八度：C5, D5, E5, G5, A5, C6, D6, E6, G6, A6, C7）。 */
const PENTATONIC_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24] as const;

/**
 * 双模音频系统：
 * 1. 优先解码播放本地 public/assets/audio/ 中的 Kenney CC0 真实音效（玻璃碎裂 / 沉闷撞击 / 极简点击与重开）。
 * 2. 若某条音频加载或解码失败（例如 iOS Safari 不支持 .ogg），自动按单条无缝降级为
 *    Web Audio API 实时合成音效（动态升调低频风噪 + 玻璃碎裂高频白噪脉冲 + 五声音阶升调连击音）。
 * 3. 在用户首次点击、触摸（touchstart/pointerdown）或按键时自动执行 AudioContext.resume()，
 *    全面兼容 iOS Safari 与安卓浏览器自动播放策略。
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private diveNoiseGain: GainNode | null = null;
  private diveNoiseFilter: BiquadFilterNode | null = null;
  private diveSubOsc: OscillatorNode | null = null;
  private diveSubGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private rawBuffers: Partial<Record<SfxKey, ArrayBuffer | null>> = {};
  private readonly decodedBuffers = new Map<SfxKey, AudioBuffer>();
  private decodingStarted = false;
  private unlocked = false;
  private shatterToggle = 0;

  private readonly boundFirstTouchUnlock: () => void;

  constructor() {
    this.boundFirstTouchUnlock = () => this.unlock();
    window.addEventListener('touchstart', this.boundFirstTouchUnlock, { passive: true });
    window.addEventListener('pointerdown', this.boundFirstTouchUnlock, { passive: true });
    window.addEventListener('keydown', this.boundFirstTouchUnlock, { passive: true });
  }

  /** 注入已预下载的本地 CC0 音频二进制数据。 */
  public attachAudioBuffers(buffers: Record<SfxKey, ArrayBuffer | null>): void {
    this.rawBuffers = buffers;
    if (this.ctx && !this.decodingStarted) {
      this.decodeAllBuffers();
    }
  }

  /** 报告当前成功解码的真实 CC0 音效条数。 */
  public getDecodedClipCount(): number {
    return this.decodedBuffers.size;
  }

  /** 在用户首次交互时创建并恢复 AudioContext（兼容 iOS Safari / Android）。 */
  public unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          return;
        }
        this.ctx = new AudioCtx();
        this.setupNoiseAndDiveBus(this.ctx);
      }

      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }

      if (!this.unlocked) {
        this.unlocked = true;
        window.removeEventListener('touchstart', this.boundFirstTouchUnlock);
        window.removeEventListener('pointerdown', this.boundFirstTouchUnlock);
        window.removeEventListener('keydown', this.boundFirstTouchUnlock);
      }

      if (!this.decodingStarted && Object.keys(this.rawBuffers).length > 0) {
        this.decodeAllBuffers();
      }
    } catch {
      // 静默容错受限浏览器环境
    }
  }

  private setupNoiseAndDiveBus(ctx: AudioContext): void {
    // 1 秒白噪缓冲：用于动态风声与高频玻璃碎裂降级脉冲
    const bufferSize = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;

    // 通道 A：带通风声
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 260;
    filter.Q.value = 1.4;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;

    noise.connect(filter).connect(noiseGain).connect(ctx.destination);
    noise.start();

    // 通道 B：随速度动态升调的低频穿刺风压嗡鸣
    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 54;

    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 170;

    const subGain = ctx.createGain();
    subGain.gain.value = 0;

    subOsc.connect(subFilter).connect(subGain).connect(ctx.destination);
    subOsc.start();

    this.diveNoiseFilter = filter;
    this.diveNoiseGain = noiseGain;
    this.diveSubOsc = subOsc;
    this.diveSubGain = subGain;
  }

  private decodeAllBuffers(): void {
    if (!this.ctx) return;
    this.decodingStarted = true;
    const ctx = this.ctx;

    for (const [key, raw] of Object.entries(this.rawBuffers) as [SfxKey, ArrayBuffer | null][]) {
      if (!raw) continue;
      const copy = raw.slice(0);
      ctx
        .decodeAudioData(copy)
        .then((decoded) => {
          this.decodedBuffers.set(key, decoded);
        })
        .catch(() => {
          // 解码失败（如 iOS 不支持 .ogg）时静默回退至 Web Audio 实时合成
        });
    }
  }

  private playDecodedClip(key: SfxKey, volume: number, playbackRate = 1): boolean {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    const buffer = this.decodedBuffers.get(key);
    if (!buffer) return false;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;

    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    source.connect(gain).connect(this.ctx.destination);
    source.start();
    return true;
  }

  /**
   * 根据俯冲混合度与当前下坠速度倍率，动态调节低频风声的音高与频谱张力。
   */
  public setDiveMetrics(diveBlend: number, speedRatio = 1): void {
    if (
      !this.ctx ||
      !this.diveNoiseGain ||
      !this.diveNoiseFilter ||
      !this.diveSubOsc ||
      !this.diveSubGain ||
      this.ctx.state !== 'running'
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const d = Math.max(0, Math.min(1, diveBlend));
    const speedFactor = Math.max(0.6, Math.min(3.0, speedRatio));

    // 气动带通风声随俯冲与速度持续拉高频率
    this.diveNoiseGain.gain.setTargetAtTime(d * 0.088, now, 0.04);
    this.diveNoiseFilter.frequency.setTargetAtTime(
      220 + d * 480 + (speedFactor - 1) * 180,
      now,
      0.045,
    );

    // 低频风压嗡鸣随速度平滑升调（52Hz -> ~118Hz）
    this.diveSubGain.gain.setTargetAtTime(d * 0.068, now, 0.045);
    this.diveSubOsc.frequency.setTargetAtTime(
      52 + d * 38 + (speedFactor - 1) * 18,
      now,
      0.05,
    );
  }

  /**
   * 播放琥珀脆板击碎音效：
   * - 优先播放 Kenney CC0 玻璃碎裂音效，并叠加按 C 大调五声音阶逐级升高的连击晶振；
   * - 若真实音效不可用，自动降级为高频白噪玻璃碎裂脉冲 + 五声音阶升调正弦波。
   */
  public playShatter(combo: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;

    const noteIdx = Math.min(PENTATONIC_SEMITONES.length - 1, Math.max(0, combo - 1));
    const semitones = PENTATONIC_SEMITONES[noteIdx];
    const pitchRatio = Math.pow(2, semitones / 12);

    const clipKey: SfxKey = this.shatterToggle % 2 === 0 ? 'shatter1' : 'shatter2';
    this.shatterToggle += 1;

    // 玻璃采样叠加温和的音阶上扬，保持清脆不失真
    const sampleRate = 0.96 + (pitchRatio - 1) * 0.32;
    const playedReal = this.playDecodedClip(clipKey, 0.56, Math.min(1.6, sampleRate));

    if (!playedReal) {
      this.playSynthGlassNoiseBurst();
    }

    // 五声音阶逐级升高正弦波连击音
    this.playPentatonicComboChime(semitones, playedReal ? 0.1 : 0.15);
  }

  /** 播放擦边险过（+50 CLOSE）短促凌厉提示音。 */
  public playNearMiss(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(987.77, now); // B5
    osc.frequency.exponentialRampToValueAtTime(1479.98, now + 0.065); // F#6

    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** 播放撞击死亡音效（优先 Kenney 重击采样，降级为低频冲击合成）。 */
  public playCrash(): void {
    if (!this.ctx || this.ctx.state !== 'running') return;

    const playedReal = this.playDecodedClip('crash', 0.68, 0.92);
    if (playedReal) {
      this.playSynthCrashSub(0.11);
      return;
    }

    this.playSynthCrashSub(0.22);
    this.playSynthGlassNoiseBurst(0.12, 900);
  }

  /** 播放开局或瞬间重开的极简 UI 提示音。 */
  public playStart(isRestart = false): void {
    if (!this.ctx || this.ctx.state !== 'running') return;

    const key: SfxKey = isRestart ? 'restart' : 'click';
    if (this.playDecodedClip(key, 0.36, isRestart ? 1.06 : 1.0)) {
      return;
    }

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isRestart ? 380 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(isRestart ? 760 : 620, now + 0.075);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** 自动降级合成：玻璃碎裂白噪高频脉冲。 */
  private playSynthGlassNoiseBurst(peakGain = 0.18, centerFreq = 4400): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(centerFreq, now);
    filter.frequency.exponentialRampToValueAtTime(centerFreq * 0.45, now + 0.16);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
  }

  /** 五声音阶连击清脆和声（主音 + 柔和泛音）。 */
  private playPentatonicComboChime(semitones: number, volume: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const rootFreq = 523.25 * Math.pow(2, semitones / 12); // C5 基准五声音阶

    const osc1 = this.ctx.createOscillator();
    const gain1 = this.ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(rootFreq, now);

    gain1.gain.setValueAtTime(volume, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc1.connect(gain1).connect(this.ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    // 轻柔八度晶莹泛音
    const osc2 = this.ctx.createOscillator();
    const gain2 = this.ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(rootFreq * 2, now);
    gain2.gain.setValueAtTime(volume * 0.28, now);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc2.connect(gain2).connect(this.ctx.destination);
    osc2.start(now);
    osc2.stop(now + 0.15);
  }

  private playSynthCrashSub(volume: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.24);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  public dispose(): void {
    window.removeEventListener('touchstart', this.boundFirstTouchUnlock);
    window.removeEventListener('pointerdown', this.boundFirstTouchUnlock);
    window.removeEventListener('keydown', this.boundFirstTouchUnlock);
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
