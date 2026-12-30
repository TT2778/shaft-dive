import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAYER_WORLD_ANGLE,
  TWO_PI,
  angularDistanceToSectorEdge,
  computeRelativeAngle,
  evaluateNearMiss,
  evaluateRingCollision,
  isAngleInSector,
  isDepthOverlapping,
  normalizeAngle,
  type ObstacleRingCollider,
  type PlayerCollisionState,
} from './collision';
import {
  clampNextPassSlot,
  computeBufferedRingSpacing,
  computeMaxReachableSlotDelta,
  minimalSlotAngleDiff,
} from './levelMath';

const DEG = Math.PI / 180;

function makePlayer(overrides: Partial<PlayerCollisionState> = {}): PlayerCollisionState {
  return {
    prevZ: -10,
    currZ: -10,
    halfDepth: 0.25,
    worldAngle: DEFAULT_PLAYER_WORLD_ANGLE, // 270°
    shaftAngle: 0,
    isDiving: false,
    solidAngleMargin: 0,
    amberAngleMargin: 0,
    ...overrides,
  };
}

describe('collision math module', () => {
  describe('normalizeAngle', () => {
    it('将负角与超周角归一化至 [0, 2π)', () => {
      expect(normalizeAngle(0)).toBe(0);
      expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 10);
      expect(normalizeAngle(TWO_PI)).toBe(0);
      expect(normalizeAngle(TWO_PI + Math.PI / 4)).toBeCloseTo(Math.PI / 4, 10);
      expect(normalizeAngle(-TWO_PI - Math.PI / 3)).toBeCloseTo((5 * Math.PI) / 3, 10);
    });
  });

  describe('computeRelativeAngle', () => {
    it('准确叠加深井旋转与障碍层自转', () => {
      // 玩家在 270°，深井旋转 +30°，障碍层自转 +60° => 局部相对角应为 180°
      const rel = computeRelativeAngle(270 * DEG, 30 * DEG, 60 * DEG);
      expect(rel).toBeCloseTo(180 * DEG, 10);

      // 跨越 0° 边界
      const wrapped = computeRelativeAngle(20 * DEG, 50 * DEG, 0);
      expect(wrapped).toBeCloseTo(330 * DEG, 10);
    });
  });

  describe('isAngleInSector', () => {
    it('普通扇形区间内与区间外判定准确', () => {
      expect(isAngleInSector(45 * DEG, 30 * DEG, 60 * DEG)).toBe(true);
      expect(isAngleInSector(30 * DEG, 30 * DEG, 60 * DEG)).toBe(true);
      expect(isAngleInSector(90 * DEG, 30 * DEG, 60 * DEG)).toBe(true);
      expect(isAngleInSector(29 * DEG, 30 * DEG, 60 * DEG)).toBe(false);
      expect(isAngleInSector(91 * DEG, 30 * DEG, 60 * DEG)).toBe(false);
    });

    it('跨越 0 / 2π 边界的扇形判定准确', () => {
      // 扇形从 340° 逆时针张开 50° -> 覆盖 [340°, 360°) ∪ [0°, 30°]
      expect(isAngleInSector(350 * DEG, 340 * DEG, 50 * DEG)).toBe(true);
      expect(isAngleInSector(0, 340 * DEG, 50 * DEG)).toBe(true);
      expect(isAngleInSector(25 * DEG, 340 * DEG, 50 * DEG)).toBe(true);
      expect(isAngleInSector(335 * DEG, 340 * DEG, 50 * DEG)).toBe(false);
      expect(isAngleInSector(35 * DEG, 340 * DEG, 50 * DEG)).toBe(false);
    });

    it('支持正容差扩张与负容差收缩', () => {
      // [60°, 120°]
      expect(isAngleInSector(57 * DEG, 60 * DEG, 60 * DEG, 5 * DEG)).toBe(true);
      expect(isAngleInSector(54 * DEG, 60 * DEG, 60 * DEG, 5 * DEG)).toBe(false);

      // 负容差（边缘略微宽容实体墙）
      expect(isAngleInSector(62 * DEG, 60 * DEG, 60 * DEG, -4 * DEG)).toBe(false);
      expect(isAngleInSector(66 * DEG, 60 * DEG, 60 * DEG, -4 * DEG)).toBe(true);
    });

    it('零张角返回 false，整圆返回 true', () => {
      expect(isAngleInSector(10 * DEG, 0, 0)).toBe(false);
      expect(isAngleInSector(123 * DEG, 0, TWO_PI)).toBe(true);
    });
  });

  describe('isDepthOverlapping', () => {
    it('静态切片重合与远离判定', () => {
      expect(isDepthOverlapping(-10, -10, -10, 0.4, 0.2)).toBe(true);
      expect(isDepthOverlapping(-9.45, -9.45, -10, 0.4, 0.2)).toBe(true);
      expect(isDepthOverlapping(-9.2, -9.2, -10, 0.4, 0.2)).toBe(false);
    });

    it('高速俯冲跨帧扫掠不穿模', () => {
      // 单帧从 -8 俯冲到 -13，直接穿过位于 -10.5 的薄片障碍
      expect(isDepthOverlapping(-8, -13, -10.5, 0.35, 0.2)).toBe(true);
      // 还没到达
      expect(isDepthOverlapping(-5, -8, -10.5, 0.35, 0.2)).toBe(false);
      // 已经飞过
      expect(isDepthOverlapping(-12, -16, -10.5, 0.35, 0.2)).toBe(false);
    });
  });

  describe('evaluateRingCollision', () => {
    const baseRing: ObstacleRingCollider = {
      z: -10,
      halfThickness: 0.4,
      spinAngle: 0,
      active: true,
      sectors: [
        // 实体墙覆盖 [240°, 300°]（默认包含玩家 270°）
        { startAngle: 240 * DEG, sweepAngle: 60 * DEG, kind: 'solid', intact: true },
        // 琥珀脆板覆盖 [300°, 360°]
        { startAngle: 300 * DEG, sweepAngle: 60 * DEG, kind: 'amber', intact: true },
      ],
    };

    it('深度未重合时不触发碰撞', () => {
      const res = evaluateRingCollision(
        makePlayer({ prevZ: -5, currZ: -6 }),
        baseRing,
      );
      expect(res.outcome).toBe('none');
      expect(res.sectorIndex).toBe(-1);
    });

    it('撞到白色实体墙无论是否俯冲均判定死亡', () => {
      const normalHit = evaluateRingCollision(makePlayer({ isDiving: false }), baseRing);
      expect(normalHit.outcome).toBe('crash_solid');
      expect(normalHit.sectorIndex).toBe(0);

      const diveHit = evaluateRingCollision(makePlayer({ isDiving: true }), baseRing);
      expect(diveHit.outcome).toBe('crash_solid');
      expect(diveHit.sectorIndex).toBe(0);
    });

    it('琥珀脆板：普通速度致死，俯冲状态击碎得分', () => {
      // 将深井旋转 -60°，使玩家相对角来到 270° - (-60°) = 330°（落入琥珀区 [300°, 360°]）
      const normalAmber = evaluateRingCollision(
        makePlayer({ shaftAngle: -60 * DEG, isDiving: false }),
        baseRing,
      );
      expect(normalAmber.outcome).toBe('crash_amber');
      expect(normalAmber.sectorIndex).toBe(1);

      const diveAmber = evaluateRingCollision(
        makePlayer({ shaftAngle: -60 * DEG, isDiving: true }),
        baseRing,
      );
      expect(diveAmber.outcome).toBe('shatter_amber');
      expect(diveAmber.sectorIndex).toBe(1);
    });

    it('穿过缺口安全通过', () => {
      // 玩家相对角来到 90°（落入缺口 [0°, 240°)）
      const clear = evaluateRingCollision(
        makePlayer({ shaftAngle: 180 * DEG }),
        baseRing,
      );
      expect(clear.outcome).toBe('none');
      expect(clear.sectorIndex).toBe(-1);
    });

    it('障碍层自转会动态改变命中的扇形区间', () => {
      // 障碍层自转 -60° 后，玩家相对角变为 270° - 0 - (-60°) = 330°，命中琥珀板
      const spinningRing: ObstacleRingCollider = {
        ...baseRing,
        spinAngle: -60 * DEG,
      };
      const res = evaluateRingCollision(makePlayer({ isDiving: true }), spinningRing);
      expect(res.outcome).toBe('shatter_amber');
      expect(res.sectorIndex).toBe(1);
    });

    it('同时擦碰实体墙与琥珀脆板边界时，实体墙致死优先', () => {
      // 玩家正好在 300° 交界处（shaftAngle = -30° => relativeAngle = 300°）
      const res = evaluateRingCollision(
        makePlayer({ shaftAngle: -30 * DEG, isDiving: true }),
        baseRing,
      );
      expect(res.outcome).toBe('crash_solid');
      expect(res.sectorIndex).toBe(0);
    });

    it('已击碎的琥珀脆板或未激活障碍层不再触发碰撞', () => {
      const brokenRing: ObstacleRingCollider = {
        ...baseRing,
        sectors: [
          baseRing.sectors[0],
          { ...baseRing.sectors[1], intact: false },
        ],
      };
      expect(
        evaluateRingCollision(makePlayer({ shaftAngle: -60 * DEG }), brokenRing).outcome,
      ).toBe('none');

      const inactiveRing: ObstacleRingCollider = {
        ...baseRing,
        active: false,
      };
      expect(evaluateRingCollision(makePlayer(), inactiveRing).outcome).toBe('none');
    });
  });

  describe('angularDistanceToSectorEdge & evaluateNearMiss', () => {
    it('精确计算跨越 0° 边界时的扇形最近边缘角距离', () => {
      // 扇形 [340°, 20°]（start=340°, sweep=40°）
      expect(angularDistanceToSectorEdge(350 * DEG, 340 * DEG, 40 * DEG)).toBe(0);
      expect(angularDistanceToSectorEdge(334 * DEG, 340 * DEG, 40 * DEG)).toBeCloseTo(6 * DEG, 8);
      expect(angularDistanceToSectorEdge(27 * DEG, 340 * DEG, 40 * DEG)).toBeCloseTo(7 * DEG, 8);
    });

    it('极贴近实体墙边缘穿过缺口触发 Near Miss，远离缺口或仅擦琥珀板不触发', () => {
      const ring: ObstacleRingCollider = {
        z: -10,
        halfThickness: 0.4,
        spinAngle: 0,
        active: true,
        sectors: [
          { startAngle: 200 * DEG, sweepAngle: 60 * DEG, kind: 'solid', intact: true }, // [200°, 260°]
          { startAngle: 300 * DEG, sweepAngle: 60 * DEG, kind: 'amber', intact: true }, // [300°, 360°]
        ],
      };

      const threshold = 10 * DEG;
      // 距实体墙终点 260° 仅差 6° -> 触发 Near Miss
      expect(evaluateNearMiss(266 * DEG, ring, threshold)).toBe(true);
      // 距实体墙起点 200° 仅差 8° -> 触发 Near Miss
      expect(evaluateNearMiss(192 * DEG, ring, threshold)).toBe(true);
      // 在缺口中央 280°（距实体墙 20°）-> 不触发
      expect(evaluateNearMiss(280 * DEG, ring, threshold)).toBe(false);
      // 贴近琥珀板 295°（距实体墙 35°）-> 不触发实体墙 Near Miss
      expect(evaluateNearMiss(295 * DEG, ring, threshold)).toBe(false);
      // 位于实体墙内部 230° -> 不触发 Near Miss
      expect(evaluateNearMiss(230 * DEG, ring, threshold)).toBe(false);
    });
  });

  describe('level reachability & amber buffer spacing', () => {
    it('高速俯冲角度可达性约束严格小于 60% 最大角速度可转范围', () => {
      const slotAngle = TWO_PI / 12; // 30°
      // 间距 24、俯冲速度 72、最大角速度 3.6 rad/s => 穿过时间 0.333s => 60% 可转 0.72 rad (~41°) => 最多偏移 1 槽位
      const maxSlots = computeMaxReachableSlotDelta(24, 72, 3.6, slotAngle, 0.6);
      expect(maxSlots).toBe(1);

      const nextSlot = clampNextPassSlot(11, 4, maxSlots, 12);
      expect(nextSlot).toBe(0);
      expect(minimalSlotAngleDiff(11, nextSlot, 12)).toBeLessThanOrEqual(slotAngle + 1e-9);
    });

    it('琥珀层之后自动拉长至 1.35 倍缓冲间距', () => {
      expect(computeBufferedRingSpacing(20, false)).toBe(20);
      expect(computeBufferedRingSpacing(20, true, 1.35)).toBeCloseTo(27, 8);
    });
  });
});
