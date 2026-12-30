import { DEFAULT_PLAYER_WORLD_ANGLE, TWO_PI } from '../core/collision';

/** 深井多边形边数（十二边形）。 */
export const SHAFT_SIDES = 12;

/** 单个扇形槽位对应的弧度（30°）。 */
export const SLOT_ANGLE = TWO_PI / SHAFT_SIDES;

/** 深井内壁半径。 */
export const SHAFT_RADIUS = 6.2;

/** 障碍扇形内径（保留中心深渊视野孔洞，便于提前预判前方 2–3 层障碍）。 */
export const OBSTACLE_INNER_RADIUS = 1.55;

/** 障碍扇形外径（与深井内壁严丝合缝）。 */
export const OBSTACLE_OUTER_RADIUS = 6.14;

/** 玩家与 3D 角色所在的横截面 6 点钟轨道半径。 */
export const PLAYER_ORBIT_RADIUS = 3.55;

/** 玩家世界角（屏幕正下方 6 点钟方向）。 */
export const PLAYER_WORLD_ANGLE = DEFAULT_PLAYER_WORLD_ANGLE;

/** 深井单段长度与对象池段数（总可视深井约 208 单位）。 */
export const SHAFT_SEGMENT_LENGTH = 8.0;
export const SHAFT_SEGMENT_COUNT = 26;

/** 障碍环对象池容量与每个障碍层最大扇形数。 */
export const RING_POOL_SIZE = 16;
export const MAX_SECTORS_PER_RING = 4;

/** 障碍切片与玩家的碰撞厚度参数。 */
export const RING_HALF_THICKNESS = 0.36;
export const PLAYER_HALF_DEPTH = 0.24;

/**
 * 宽容判定箱（视觉大、判定小）：
 * 实体墙判定向内收缩 5.5°（仅角色核心躯干约 65–70% 宽度致死），
 * 让张开的双臂掠过墙缘时稳定触发「+50 擦边」爽感；琥珀脆板适度放宽 4.5° 提升穿刺容错。
 */
export const SOLID_ANGLE_MARGIN = -(5.5 * Math.PI) / 180;
export const AMBER_ANGLE_MARGIN = (4.5 * Math.PI) / 180;

/** 擦边险过（Near Miss）角度阈值与加分。 */
export const NEAR_MISS_ANGLE_RAD = (14 * Math.PI) / 180;
export const NEAR_MISS_BONUS_SCORE = 50;

/** 速度与节奏参数。 */
export const BASE_FALL_SPEED = 31;
export const MAX_BONUS_FALL_SPEED = 13;
export const DIVE_SPEED_MULTIPLIER = 2.15;
export const RING_SPACING_START = 24;
export const RING_SPACING_MIN = 18.5;
/** 含琥珀脆板障碍层后的 Z 轴缓冲间距倍率（1.35×）。 */
export const AMBER_POST_BUFFER_MULTIPLIER = 1.35;

/** 25 秒后激活缓慢自转障碍层。 */
export const ROTATION_STAGE_SECONDS = 25;

/** 死亡后允许重开的防误触冷却时长（350ms）。 */
export const RESTART_LOCKOUT_SECONDS = 0.35;

/** 撞碎琥珀脆板的顿帧时长（45ms Hit-Stop）与短暂穿刺无敌保护（160ms）。 */
export const HITSTOP_SHATTER_SECONDS = 0.045;
export const POST_SHATTER_GRACE_SECONDS = 0.16;

/** 第三人称相机构图与俯冲 FOV 参数（俯冲平滑拉宽 +14°）。 */
export const BASE_CAMERA_FOV = 64;
export const DIVE_FOV_BOOST = 14;
export const MAX_CAMERA_FOV = 114;

/** 旋转操控参数：PC 端高起步加速度 + 强松手阻尼消除惯性发飘；触屏采用屏幕短边归一化映射。 */
export const KEYBOARD_MAX_TURN_SPEED = 3.7; // rad/s
export const KEYBOARD_TURN_ACCEL = 44.0;
export const KEYBOARD_TURN_DECAY = 26.0;
/** 单指横滑半屏（0.5 * min(w,h)）旋转约 0.7π，全短边对应 1.4π。 */
export const SHORT_SIDE_DRAG_RADIANS = Math.PI * 1.4;

export type SensitivityPreset = 'low' | 'medium' | 'high';

export const SENSITIVITY_MULTIPLIERS: Record<SensitivityPreset, number> = {
  low: 0.74,
  medium: 1.0,
  high: 1.3,
};

/** 分数与倍率参数。 */
export const BASE_DEPTH_SCORE_RATE = 10;
export const AMBER_SHATTER_BASE_SCORE = 250;
export const NORMAL_MULTIPLIER = 1;
export const DIVE_MULTIPLIER = 5;
export const COMBO_DECAY_SECONDS = 4.8;

/** 建筑极简配色定调：建筑白灰 + 朱红警示线 + 发光琥珀。 */
export const COLOR_CONCRETE_WHITE = 0xeceff3;
export const COLOR_VERMILION = 0xe63946;
export const COLOR_AMBER = 0xff9f1c;

/** localStorage 键名。 */
export const BEST_SCORE_STORAGE_KEY = 'shaft_dive_best_score_v1';
export const SENSITIVITY_PC_STORAGE_KEY = 'shaft_dive_sens_pc_v1';
export const SENSITIVITY_TOUCH_STORAGE_KEY = 'shaft_dive_sens_touch_v1';
