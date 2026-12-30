import { TWO_PI } from './collision';

/**
 * 计算在高速俯冲（DIVE）状态下，玩家穿过相邻两层障碍间距时
 * 按最大旋转角速度的 safetyFactor（默认 60%）所能安全转过的最大槽位偏移量。
 * 从算法上杜绝「俯冲后必死」的物理死局。
 */
export function computeMaxReachableSlotDelta(
  spacingZ: number,
  diveFallSpeed: number,
  maxTurnSpeedRad: number,
  slotAngleRad: number,
  safetyFactor = 0.6,
): number {
  if (spacingZ <= 0 || diveFallSpeed <= 0 || maxTurnSpeedRad <= 0 || slotAngleRad <= 0) {
    return 1;
  }
  const travelTimeSec = spacingZ / diveFallSpeed;
  const reachableAngle = travelTimeSec * (maxTurnSpeedRad * safetyFactor);
  return Math.max(1, Math.floor(reachableAngle / slotAngleRad));
}

/**
 * 将下一层安全缺口/琥珀区中心槽位限制在可达角差范围内。
 */
export function clampNextPassSlot(
  prevSlot: number,
  desiredDeltaSlots: number,
  maxDeltaSlots: number,
  sides = 12,
): number {
  const clampedDelta = Math.max(-maxDeltaSlots, Math.min(maxDeltaSlots, desiredDeltaSlots));
  const raw = prevSlot + clampedDelta;
  return ((raw % sides) + sides) % sides;
}

/**
 * 计算两个十二边形槽位之间的最小循环角差（弧度）。
 */
export function minimalSlotAngleDiff(slotA: number, slotB: number, sides = 12): number {
  const diff = Math.abs((((slotA - slotB) % sides) + sides) % sides);
  const shortestSlots = Math.min(diff, sides - diff);
  return shortestSlots * (TWO_PI / sides);
}

/**
 * 凡上一层包含琥珀脆板时，自动将与下一层的 Z 轴缓冲间距拉长至常规间距的 1.35 倍，
 * 抵消俯冲加速压缩掉的反应时间。
 */
export function computeBufferedRingSpacing(
  baseSpacingZ: number,
  prevRingHadAmber: boolean,
  amberBufferMultiplier = 1.35,
): number {
  return prevRingHadAmber ? baseSpacingZ * amberBufferMultiplier : baseSpacingZ;
}
