import * as THREE from 'three';

/**
 * 根据屏幕宽高比动态计算垂直 FOV，确保手机竖屏与 PC 横屏中
 * 十二边形深井横截面的有效视野比例一致。
 *
 * - 横屏（aspect >= 1）：高度是限制轴，保持基础垂直 FOV。
 * - 竖屏（aspect < 1）：宽度是限制轴，锁定水平 FOV 等于基础 FOV，反推垂直 FOV。
 */
export function computeAdaptiveVerticalFov(
  baseFovDeg: number,
  aspect: number,
  maxFovDeg = 110,
): number {
  const safeAspect = Math.max(aspect, 0.35);
  if (safeAspect >= 1) {
    return baseFovDeg;
  }

  const halfBaseRad = THREE.MathUtils.degToRad(baseFovDeg * 0.5);
  const vFovRad = 2 * Math.atan(Math.tan(halfBaseRad) / safeAspect);
  const vFovDeg = THREE.MathUtils.radToDeg(vFovRad);
  return Math.min(maxFovDeg, Math.max(baseFovDeg, vFovDeg));
}
