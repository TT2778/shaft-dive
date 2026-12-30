/**
 * 纯数学碰撞判定模块（零 Three.js 依赖）。
 *
 * 坐标系约定：
 * - 玩家沿 -Z 轴持续下坠，位于深井横截面的底部（默认世界角 -π/2）。
 * - 深井整体绕 +Z 轴旋转 `shaftAngle`，障碍层可额外绕 +Z 轴自转 `spinAngle`。
 * - 障碍扇形在自身局部 XY 平面内以逆时针区间 [startAngle, startAngle + sweepAngle] 定义。
 * - 玩家在障碍层局部坐标系中的相对角为：
 *     relativeAngle = normalizeAngle(playerWorldAngle - shaftAngle - spinAngle)
 */

export const TWO_PI = Math.PI * 2;
const ANGLE_EPSILON = 1e-9;

/** 玩家默认所在横截面世界角度（屏幕正下方 6 点钟方向，-π/2）。 */
export const DEFAULT_PLAYER_WORLD_ANGLE = -Math.PI / 2;

export type ObstacleSectorKind = 'solid' | 'amber';

export type CollisionOutcome =
  | 'none'
  | 'crash_solid'
  | 'crash_amber'
  | 'shatter_amber';

export interface ObstacleSector {
  /** 扇形起始角（弧度，障碍层局部坐标系）。 */
  startAngle: number;
  /** 扇形张角（弧度，逆时针为正，范围 [0, 2π]）。 */
  sweepAngle: number;
  /** 障碍类型：solid 为白色实体墙，amber 为发光琥珀脆板。 */
  kind: ObstacleSectorKind;
  /** 该扇形是否仍然完整存在（琥珀脆板击碎后设为 false）。 */
  intact: boolean;
}

export interface ObstacleRingCollider {
  /** 障碍层中心所在的 Z 坐标（负值表示更深）。 */
  z: number;
  /** 障碍层沿 Z 轴的半厚度。 */
  halfThickness: number;
  /** 障碍层自身的累计旋转角（弧度，25 秒后开始自转）。 */
  spinAngle: number;
  /** 障碍层是否处于激活状态。 */
  active: boolean;
  /** 组成该障碍层的扇形列表。 */
  sectors: readonly ObstacleSector[];
}

export interface PlayerCollisionState {
  /** 上一帧玩家深度 Z。 */
  prevZ: number;
  /** 当前帧玩家深度 Z。 */
  currZ: number;
  /** 玩家沿 Z 轴的碰撞半长度。 */
  halfDepth: number;
  /** 玩家所处的横截面世界角度（默认 -π/2）。 */
  worldAngle: number;
  /** 深井当前的整体旋转角（弧度）。 */
  shaftAngle: number;
  /** 是否处于俯冲加速状态（DIVE）。 */
  isDiving: boolean;
  /** 判定实体墙时的角度容差（弧度；正值扩大碰撞范围，负值略微宽容边缘）。 */
  solidAngleMargin?: number;
  /** 判定琥珀脆板时的角度容差（弧度；可略大于 0 使击碎手感更爽快）。 */
  amberAngleMargin?: number;
}

export interface RingCollisionResult {
  outcome: CollisionOutcome;
  /** 命中的扇形下标；未命中时为 -1。 */
  sectorIndex: number;
  /** 玩家在该障碍层局部坐标系中的归一化相对角 [0, 2π)。 */
  relativeAngle: number;
}

/**
 * 将任意有限弧度归一化到 [0, 2π) 区间。
 */
export function normalizeAngle(angle: number): number {
  const wrapped = angle % TWO_PI;
  const normalized = wrapped < 0 ? wrapped + TWO_PI : wrapped;
  return normalized >= TWO_PI ? 0 : normalized;
}

/**
 * 计算玩家在指定障碍层局部坐标系中的相对角（归一化到 [0, 2π)）。
 */
export function computeRelativeAngle(
  playerWorldAngle: number,
  shaftAngle: number,
  ringSpinAngle = 0,
): number {
  return normalizeAngle(playerWorldAngle - shaftAngle - ringSpinAngle);
}

/**
 * 判断角度 `angle` 是否落入逆时针扇形区间 [startAngle, startAngle + sweepAngle]。
 * 支持跨 0 / 2π 边界环绕，以及正/负角度容差 `angularMargin`。
 */
export function isAngleInSector(
  angle: number,
  startAngle: number,
  sweepAngle: number,
  angularMargin = 0,
): boolean {
  if (sweepAngle <= 0) {
    return false;
  }

  const effectiveSweep = sweepAngle + angularMargin * 2;
  if (effectiveSweep <= 0) {
    return false;
  }
  if (effectiveSweep >= TWO_PI) {
    return true;
  }

  const effectiveStart = startAngle - angularMargin;
  const delta = normalizeAngle(angle - effectiveStart);
  return delta <= effectiveSweep + ANGLE_EPSILON || delta >= TWO_PI - ANGLE_EPSILON;
}

/**
 * 计算角度 `angle` 到扇形区间 [startAngle, startAngle + sweepAngle] 最近边缘的弧度距离。
 * 若角度位于扇形内部则返回 0；若扇形张角 <= 0 返回 +Infinity。
 */
export function angularDistanceToSectorEdge(
  angle: number,
  startAngle: number,
  sweepAngle: number,
): number {
  if (sweepAngle <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (sweepAngle >= TWO_PI) {
    return 0;
  }

  const delta = normalizeAngle(angle - startAngle);
  if (delta <= sweepAngle + ANGLE_EPSILON || delta >= TWO_PI - ANGLE_EPSILON) {
    return 0;
  }

  const distToEnd = delta - sweepAngle;
  const distToStart = TWO_PI - delta;
  return Math.min(distToEnd, distToStart);
}

/**
 * 判断玩家穿过障碍层缺口时是否触发「擦边险过（Near Miss）」：
 * 仅针对完整的白色实体墙（solid），当玩家未撞墙且距最近实体墙边缘角度
 * 处于 (0, thresholdRad] 内时返回 true。
 */
export function evaluateNearMiss(
  relativeAngle: number,
  ring: ObstacleRingCollider,
  thresholdRad: number,
): boolean {
  if (!ring.active || thresholdRad <= 0) {
    return false;
  }

  let minSolidDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ring.sectors.length; i += 1) {
    const sector = ring.sectors[i];
    if (!sector.intact || sector.kind !== 'solid') {
      continue;
    }
    const dist = angularDistanceToSectorEdge(
      relativeAngle,
      sector.startAngle,
      sector.sweepAngle,
    );
    if (dist < minSolidDistance) {
      minSolidDistance = dist;
    }
  }

  return minSolidDistance > ANGLE_EPSILON && minSolidDistance <= thresholdRad + ANGLE_EPSILON;
}

/**
 * 判断玩家本帧沿 Z 轴的扫掠区间是否与障碍层切片重合。
 * 使用 [min(prevZ, currZ), max(prevZ, currZ)] 扫掠检测，避免高速俯冲穿模。
 */
export function isDepthOverlapping(
  prevZ: number,
  currZ: number,
  ringZ: number,
  ringHalfThickness: number,
  playerHalfDepth = 0,
): boolean {
  const sweepMin = Math.min(prevZ, currZ) - playerHalfDepth;
  const sweepMax = Math.max(prevZ, currZ) + playerHalfDepth;
  const ringMin = ringZ - ringHalfThickness;
  const ringMax = ringZ + ringHalfThickness;
  return sweepMin <= ringMax && sweepMax >= ringMin;
}

/**
 * 评估玩家与单个障碍层的碰撞结果。
 * 优先级：同一切片内若同时擦碰到实体墙与琥珀脆板，以实体墙致死（crash_solid）优先。
 */
export function evaluateRingCollision(
  player: PlayerCollisionState,
  ring: ObstacleRingCollider,
): RingCollisionResult {
  const relativeAngle = computeRelativeAngle(
    player.worldAngle,
    player.shaftAngle,
    ring.spinAngle,
  );

  if (!ring.active) {
    return { outcome: 'none', sectorIndex: -1, relativeAngle };
  }

  if (
    !isDepthOverlapping(
      player.prevZ,
      player.currZ,
      ring.z,
      ring.halfThickness,
      player.halfDepth,
    )
  ) {
    return { outcome: 'none', sectorIndex: -1, relativeAngle };
  }

  const solidMargin = player.solidAngleMargin ?? 0;
  const amberMargin = player.amberAngleMargin ?? 0;

  let amberHitIndex = -1;

  for (let i = 0; i < ring.sectors.length; i += 1) {
    const sector = ring.sectors[i];
    if (!sector.intact) {
      continue;
    }

    const margin = sector.kind === 'solid' ? solidMargin : amberMargin;
    if (isAngleInSector(relativeAngle, sector.startAngle, sector.sweepAngle, margin)) {
      if (sector.kind === 'solid') {
        return {
          outcome: 'crash_solid',
          sectorIndex: i,
          relativeAngle,
        };
      }
      if (amberHitIndex === -1) {
        amberHitIndex = i;
      }
    }
  }

  if (amberHitIndex !== -1) {
    return {
      outcome: player.isDiving ? 'shatter_amber' : 'crash_amber',
      sectorIndex: amberHitIndex,
      relativeAngle,
    };
  }

  return { outcome: 'none', sectorIndex: -1, relativeAngle };
}
