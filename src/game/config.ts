import { DEFAULT_PLAYER_WORLD_ANGLE, TWO_PI } from '../core/collision';

/** 深井多边形边数（十二边形）。 */
export const SHAFT_SIDES = 12;

/** 单个扇形槽位对应的弧度（30°）。 */
export const SLOT_ANGLE = TWO_PI / SHAFT_SIDES;

/** 深井内壁半径。 */
export const SHAFT_RADIUS = 6.2;

/** 障碍扇形内径（保留中心深渊视野孔洞，便于提前预判前方障碍）。 */
export const OBSTACLE_INNER_RADIUS = 1.55;

/** 障碍扇形外径（与深井内壁严丝合缝）。 */
export const OBSTACLE_OUTER_RADIUS = 6.14;

/** 玩家与相机所在的横截面半径（位于障碍扇形环带中央）。 */
export const PLAYER_ORBIT_RADIUS = 3.65;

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

/** 碰撞角度容差（实体墙略微收窄 2.5° 避免擦边误杀，琥珀板略微放宽 3.5° 提升击碎手感）。 */
export const SOLID_ANGLE_MARGIN = -(2.5 * Math.PI) / 180;
export const AMBER_ANGLE_MARGIN = (3.5 * Math.PI) / 180;

/** 擦边险过（Near Miss）角度阈值与加分。 */
export const NEAR_MISS_ANGLE_RAD = (11 * Math.PI) / 180;
export const NEAR_MISS_BONUS_SCORE = 50;

/** 速度与节奏参数。 */
export const BASE_FALL_SPEED = 32;
export const MAX_BONUS_FALL_SPEED = 14;
export const DIVE_SPEED_MULTIPLIER = 2.25;
export const RING_SPACING_START = 24;
export const RING_SPACING_MIN = 17.5;

/** 25 秒后激活缓慢自转障碍层。 */
export const ROTATION_STAGE_SECONDS = 25;

/** 死亡后允许重开的防误触冷却时长（350ms，避免俯冲按住 Space 瞬间误跳过结算页）。 */
export const RESTART_LOCKOUT_SECONDS = 0.35;

/** 撞碎琥珀脆板的顿帧时长（45ms Hit-Stop）。 */
export const HITSTOP_SHATTER_SECONDS = 0.045;

/** 相机视野与俯冲冲击参数（DIVE 平滑拉宽 +15°）。 */
export const BASE_CAMERA_FOV = 66;
export const DIVE_FOV_BOOST = 15;
export const MAX_CAMERA_FOV = 118;

/** 旋转操控参数。 */
export const KEYBOARD_MAX_TURN_SPEED = 3.4; // rad/s
export const KEYBOARD_TURN_ACCEL = 22.0;
export const KEYBOARD_TURN_DECAY = 16.0;
export const TOUCH_DRAG_SENSITIVITY = 0.0085; // rad / CSS px

/** 分数与倍率参数。 */
export const BASE_DEPTH_SCORE_RATE = 10; // 每下坠 1 单位的基础分
export const AMBER_SHATTER_BASE_SCORE = 250;
export const NORMAL_MULTIPLIER = 1;
export const DIVE_MULTIPLIER = 5;
/** 连击衰减窗口时长（秒）：连续击碎琥珀脆板会立即回满，超时或跳过脆板后归零。 */
export const COMBO_DECAY_SECONDS = 4.8;

/** 第三阶段极简建筑视觉定调色板：建筑白灰 + 朱红警示线 + 发光琥珀。 */
export const COLOR_CONCRETE_WHITE = 0xeceff3;
export const COLOR_VERMILION = 0xe63946;
export const COLOR_AMBER = 0xff9f1c;

/** localStorage 最高分键名。 */
export const BEST_SCORE_STORAGE_KEY = 'shaft_dive_best_score_v1';
