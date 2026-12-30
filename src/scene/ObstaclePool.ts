import * as THREE from 'three';
import type { ConcreteTextureSet } from '../assets/AssetBundle';
import {
  TWO_PI,
  computeRelativeAngle,
  isAngleInSector,
  normalizeAngle,
  type ObstacleRingCollider,
  type ObstacleSector,
  type ObstacleSectorKind,
} from '../core/collision';
import {
  clampNextPassSlot,
  computeBufferedRingSpacing,
  computeMaxReachableSlotDelta,
} from '../core/levelMath';
import {
  AMBER_ANGLE_MARGIN,
  AMBER_POST_BUFFER_MULTIPLIER,
  BASE_FALL_SPEED,
  COLOR_AMBER,
  COLOR_CONCRETE_WHITE,
  COLOR_VERMILION,
  DIVE_SPEED_MULTIPLIER,
  KEYBOARD_MAX_TURN_SPEED,
  MAX_BONUS_FALL_SPEED,
  MAX_SECTORS_PER_RING,
  OBSTACLE_INNER_RADIUS,
  OBSTACLE_OUTER_RADIUS,
  PLAYER_WORLD_ANGLE,
  RING_HALF_THICKNESS,
  RING_POOL_SIZE,
  RING_SPACING_MIN,
  RING_SPACING_START,
  ROTATION_STAGE_SECONDS,
  SHAFT_SIDES,
  SLOT_ANGLE,
} from '../game/config';

interface SectorMeshSlot {
  solidMesh: THREE.Mesh;
  solidWarningOutline: THREE.LineSegments;
  amberMesh: THREE.Mesh;
  amberOutline: THREE.LineSegments;
  amberHatch: THREE.LineSegments;
}

export interface PooledObstacleRing {
  group: THREE.Group;
  sectorSlots: SectorMeshSlot[];
  kineticIndicator: THREE.LineSegments;
  collider: ObstacleRingCollider;
  sectorsData: ObstacleSector[];
  spinSpeed: number;
  passed: boolean;
  hadIntactAmber: boolean;
  shatteredAnyAmber: boolean;
}

interface ShardInstance {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  scale: number;
}

type ChunkKind = 'amber_chain' | 'spiral_corridor' | 'breather_gate' | 'choice_split';

const MAX_SHARDS = 160;

/**
 * 构建与十二边形井壁严格贴合的扇形挤出几何体（局部角区间 [0, spanSlots * SLOT_ANGLE]）。
 */
function createSectorGeometry(spanSlots: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const outer = OBSTACLE_OUTER_RADIUS;
  const inner = OBSTACLE_INNER_RADIUS;

  shape.moveTo(outer, 0);
  for (let i = 1; i <= spanSlots; i += 1) {
    const a = i * SLOT_ANGLE;
    shape.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
  }
  for (let i = spanSlots; i >= 0; i -= 1) {
    const a = i * SLOT_ANGLE;
    shape.lineTo(Math.cos(a) * inner, Math.sin(a) * inner);
  }
  shape.closePath();

  const extrudeDepth = Math.max(0.12, RING_HALF_THICKNESS * 2 - 0.12);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeDepth,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.045,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geom.translate(0, 0, -extrudeDepth * 0.5);

  const uvAttr = geom.getAttribute('uv');
  if (uvAttr) {
    for (let i = 0; i < uvAttr.count; i += 1) {
      uvAttr.setXY(i, uvAttr.getX(i) * 0.18, uvAttr.getY(i) * 0.18);
    }
    uvAttr.needsUpdate = true;
  }

  geom.computeVertexNormals();
  return geom;
}

/**
 * 构建琥珀琉璃脆板内部极细斜纹几何体，在 0.38 低不透明度下仍具极高辨识度且不遮挡后方障碍。
 */
function createSectorHatchGeometry(spanSlots: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const zFace = RING_HALF_THICKNESS * 0.65;
  const inner = OBSTACLE_INNER_RADIUS + 0.22;
  const outer = OBSTACLE_OUTER_RADIUS - 0.22;
  const totalSweep = spanSlots * SLOT_ANGLE;
  const hatchCount = spanSlots * 3;

  for (let i = 0; i < hatchCount; i += 1) {
    const t0 = (i + 0.25) / hatchCount;
    const t1 = Math.min(1, t0 + 0.16 / spanSlots);
    const a0 = t0 * totalSweep;
    const a1 = t1 * totalSweep;

    const x0 = Math.cos(a0) * inner;
    const y0 = Math.sin(a0) * inner;
    const x1 = Math.cos(a1) * outer;
    const y1 = Math.sin(a1) * outer;

    positions.push(x0, y0, zFace, x1, y1, zFace);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geom;
}

function createKineticIndicatorGeometry(): THREE.BufferGeometry {
  const r = OBSTACLE_OUTER_RADIUS - 0.07;
  const zFront = RING_HALF_THICKNESS + 0.08;
  const positions: number[] = [];

  for (let i = 0; i < SHAFT_SIDES; i += 1) {
    const a0 = i * SLOT_ANGLE + 0.07;
    const a1 = (i + 1) * SLOT_ANGLE - 0.07;
    positions.push(
      Math.cos(a0) * r,
      Math.sin(a0) * r,
      zFront,
      Math.cos(a1) * r,
      Math.sin(a1) * r,
      zFront,
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geom;
}

/**
 * 障碍层与琥珀碎裂粒子对象池：
 * - 高通透琉璃质感琥珀脆板（opacity 0.38 + 极细内部斜纹 + 俯冲对准脉冲描边）；
 * - 关卡生成器集成「角度可达性约束（< 60% 最大角速度）」+「琥珀层后 1.35× 缓冲间距」+「微节奏 Chunk 拼接」。
 */
export class ObstaclePool {
  public readonly group = new THREE.Group();
  public readonly rings: PooledObstacleRing[] = [];

  private readonly sectorGeometries: THREE.BufferGeometry[] = [];
  private readonly sectorEdgeGeometries: THREE.EdgesGeometry[] = [];
  private readonly sectorHatchGeometries: THREE.BufferGeometry[] = [];
  private readonly kineticIndicatorGeom: THREE.BufferGeometry;

  private readonly solidMaterial: THREE.MeshStandardMaterial;
  private readonly solidWarningEdgeMaterial: THREE.LineBasicMaterial;
  private readonly amberMaterial: THREE.MeshPhysicalMaterial;
  private readonly amberEdgeMaterial: THREE.LineBasicMaterial;
  private readonly amberPulseEdgeMaterial: THREE.LineBasicMaterial;
  private readonly amberHatchMaterial: THREE.LineBasicMaterial;
  private readonly kineticMaterial: THREE.LineBasicMaterial;

  // 琥珀击碎碎片池（InstancedMesh，零 GC）
  private readonly shardGeometry: THREE.BufferGeometry;
  private readonly shardMaterial: THREE.MeshPhysicalMaterial;
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly shards: ShardInstance[] = [];
  private readonly dummyObj = new THREE.Object3D();

  private nextSpawnZ = -40;
  private spawnedCount = 0;
  private lastPassSlot = 9; // 9 * 30° = 270° (-π/2 6 点钟方向)
  private prevRingHadAmber = false;

  // 微节奏 Chunk 拼接状态
  private currentChunk: ChunkKind = 'amber_chain';
  private chunkRemaining = 3;
  private chunkDirection = 1;

  constructor() {
    for (let span = 1; span <= SHAFT_SIDES - 2; span += 1) {
      const geom = createSectorGeometry(span);
      this.sectorGeometries.push(geom);
      this.sectorEdgeGeometries.push(new THREE.EdgesGeometry(geom, 24));
      this.sectorHatchGeometries.push(createSectorHatchGeometry(span));
    }

    this.kineticIndicatorGeom = createKineticIndicatorGeometry();

    // 1. 建筑混凝土白灰实体墙（无自发光，保持块面锐利不过曝）
    this.solidMaterial = new THREE.MeshStandardMaterial({
      color: COLOR_CONCRETE_WHITE,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.65,
    });

    // 朱红边缘警示线（#E63946，克制 HDR 提亮触发细微泛光）
    this.solidWarningEdgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(COLOR_VERMILION).multiplyScalar(1.48),
      toneMapped: false,
      transparent: true,
      opacity: 0.94,
    });

    // 2. 高通透琉璃质感琥珀脆板（opacity 0.38，压低本体自发光防止靠近时过曝遮挡后方墙体）
    this.amberMaterial = new THREE.MeshPhysicalMaterial({
      color: COLOR_AMBER,
      emissive: new THREE.Color(COLOR_AMBER),
      emissiveIntensity: 0.72,
      roughness: 0.07,
      metalness: 0.02,
      ior: 1.52,
      reflectivity: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      specularIntensity: 0.95,
      specularColor: new THREE.Color(0xfff1cc),
      envMapIntensity: 1.85,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });

    // 常规琥珀锐利描边
    this.amberEdgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(0xffbe4d).multiplyScalar(1.38),
      toneMapped: false,
      transparent: true,
      opacity: 0.92,
    });

    // 俯冲瞄准脉冲描边（直觉提示「当前可撞碎」）
    this.amberPulseEdgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(0xffd670).multiplyScalar(1.72),
      toneMapped: false,
      transparent: true,
      opacity: 1.0,
    });

    // 内部极细斜纹
    this.amberHatchMaterial = new THREE.LineBasicMaterial({
      color: 0xffc663,
      transparent: true,
      opacity: 0.34,
    });

    this.kineticMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(COLOR_VERMILION).multiplyScalar(1.52),
      toneMapped: false,
      transparent: true,
      opacity: 0.85,
    });

    for (let r = 0; r < RING_POOL_SIZE; r += 1) {
      const ringGroup = new THREE.Group();
      const sectorSlots: SectorMeshSlot[] = [];
      const sectorsData: ObstacleSector[] = [];

      for (let s = 0; s < MAX_SECTORS_PER_RING; s += 1) {
        const solidMesh = new THREE.Mesh(this.sectorGeometries[0], this.solidMaterial);
        const solidWarningOutline = new THREE.LineSegments(
          this.sectorEdgeGeometries[0],
          this.solidWarningEdgeMaterial,
        );
        const amberMesh = new THREE.Mesh(this.sectorGeometries[0], this.amberMaterial);
        const amberOutline = new THREE.LineSegments(
          this.sectorEdgeGeometries[0],
          this.amberEdgeMaterial,
        );
        const amberHatch = new THREE.LineSegments(
          this.sectorHatchGeometries[0],
          this.amberHatchMaterial,
        );

        solidMesh.visible = false;
        solidWarningOutline.visible = false;
        amberMesh.visible = false;
        amberOutline.visible = false;
        amberHatch.visible = false;
        ringGroup.add(solidMesh, solidWarningOutline, amberMesh, amberOutline, amberHatch);
        sectorSlots.push({
          solidMesh,
          solidWarningOutline,
          amberMesh,
          amberOutline,
          amberHatch,
        });

        sectorsData.push({
          startAngle: 0,
          sweepAngle: 0,
          kind: 'solid',
          intact: false,
        });
      }

      const kineticIndicator = new THREE.LineSegments(
        this.kineticIndicatorGeom,
        this.kineticMaterial,
      );
      kineticIndicator.visible = false;
      ringGroup.add(kineticIndicator);

      const collider: ObstacleRingCollider = {
        z: 0,
        halfThickness: RING_HALF_THICKNESS,
        spinAngle: 0,
        active: false,
        sectors: sectorsData,
      };

      const pooledRing: PooledObstacleRing = {
        group: ringGroup,
        sectorSlots,
        kineticIndicator,
        collider,
        sectorsData,
        spinSpeed: 0,
        passed: false,
        hadIntactAmber: false,
        shatteredAnyAmber: false,
      };

      ringGroup.visible = false;
      this.rings.push(pooledRing);
      this.group.add(ringGroup);
    }

    // 预分配琥珀低多边形晶石碎片池（克制自发光防止连撞 3 块时白光过曝）
    this.shardGeometry = new THREE.OctahedronGeometry(0.28, 0);
    this.shardMaterial = new THREE.MeshPhysicalMaterial({
      color: COLOR_AMBER,
      emissive: new THREE.Color(COLOR_AMBER),
      emissiveIntensity: 1.18,
      roughness: 0.12,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.9,
    });
    this.shardMesh = new THREE.InstancedMesh(
      this.shardGeometry,
      this.shardMaterial,
      MAX_SHARDS,
    );
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardMesh.frustumCulled = false;

    this.dummyObj.scale.setScalar(0);
    this.dummyObj.updateMatrix();
    for (let i = 0; i < MAX_SHARDS; i += 1) {
      this.shards.push({
        active: false,
        life: 0,
        maxLife: 0.65,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: 1,
      });
      this.shardMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.shardMesh);
  }

  public applyConcreteTextures(textures: ConcreteTextureSet): void {
    this.solidMaterial.map = textures.diffuse;
    this.solidMaterial.roughnessMap = textures.roughness;
    this.solidMaterial.normalMap = textures.normal;
    if (textures.normal) {
      this.solidMaterial.normalScale.set(0.55, 0.55);
    }
    this.solidMaterial.color.setHex(COLOR_CONCRETE_WHITE);
    this.solidMaterial.roughness = 0.88;
    this.solidMaterial.needsUpdate = true;
  }

  public reset(rng: () => number): void {
    this.nextSpawnZ = -38;
    this.spawnedCount = 0;
    this.lastPassSlot = 9;
    this.prevRingHadAmber = false;
    // 开局紧接一段 3 连琥珀脆板小节奏片段，直观教学并验证连撞手感
    this.currentChunk = 'amber_chain';
    this.chunkRemaining = 3;
    this.chunkDirection = 1;

    for (let i = 0; i < this.rings.length; i += 1) {
      this.configureRing(this.rings[i], 0, rng);
    }

    this.dummyObj.scale.setScalar(0);
    this.dummyObj.updateMatrix();
    for (let i = 0; i < this.shards.length; i += 1) {
      this.shards[i].active = false;
      this.shardMesh.setMatrixAt(i, this.dummyObj.matrix);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * 俯冲状态下实时检测正前方对准的琥珀脆板，动态增强其描边脉冲亮度，
   * 无需文字即可直觉提示「当前可撞碎」。
   */
  public updateTargetHighlight(
    playerZ: number,
    shaftAngle: number,
    isDiving: boolean,
    elapsed: number,
  ): void {
    const pulse = 1.48 + 0.42 * (0.5 + 0.5 * Math.sin(elapsed * 20));
    this.amberPulseEdgeMaterial.color.setHex(0xffd269).multiplyScalar(pulse);

    let closestAmberRing: PooledObstacleRing | null = null;
    let closestAmberSectorIdx = -1;
    let bestDist = 85;

    for (let i = 0; i < this.rings.length; i += 1) {
      const ring = this.rings[i];
      if (!ring.collider.active) continue;

      // 先复位为常规描边材质
      for (let s = 0; s < MAX_SECTORS_PER_RING; s += 1) {
        ring.sectorSlots[s].amberOutline.material = this.amberEdgeMaterial;
      }

      if (!isDiving) continue;

      const dz = playerZ - ring.collider.z;
      if (dz <= 0.5 || dz >= bestDist) continue;

      const relAngle = computeRelativeAngle(
        PLAYER_WORLD_ANGLE,
        shaftAngle,
        ring.collider.spinAngle,
      );

      for (let s = 0; s < ring.sectorsData.length; s += 1) {
        const sec = ring.sectorsData[s];
        if (!sec.intact || sec.kind !== 'amber') continue;
        if (isAngleInSector(relAngle, sec.startAngle, sec.sweepAngle, AMBER_ANGLE_MARGIN)) {
          bestDist = dz;
          closestAmberRing = ring;
          closestAmberSectorIdx = s;
          break;
        }
      }
    }

    if (closestAmberRing && closestAmberSectorIdx !== -1) {
      closestAmberRing.sectorSlots[closestAmberSectorIdx].amberOutline.material =
        this.amberPulseEdgeMaterial;
    }
  }

  public update(
    gameplayDelta: number,
    realDelta: number,
    playerZ: number,
    runElapsed: number,
    rng: () => number,
  ): void {
    // 相机在角色后方约 6 单位，适当延后回收阈值确保障碍彻底飞出镜头后再复用
    const recycleZ = playerZ + 14;

    for (let i = 0; i < this.rings.length; i += 1) {
      const ring = this.rings[i];
      if (!ring.collider.active) {
        continue;
      }

      if (ring.spinSpeed !== 0) {
        ring.collider.spinAngle = normalizeAngle(
          ring.collider.spinAngle + ring.spinSpeed * gameplayDelta,
        );
        ring.group.rotation.z = ring.collider.spinAngle;
      }

      if (ring.collider.z > recycleZ) {
        this.configureRing(ring, runElapsed, rng);
      }
    }

    let dirtyShards = false;
    for (let i = 0; i < this.shards.length; i += 1) {
      const s = this.shards[i];
      if (!s.active) {
        continue;
      }
      dirtyShards = true;
      s.life += realDelta;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.shardMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }

      const k = s.life / s.maxLife;
      s.pos.addScaledVector(s.vel, realDelta);
      s.vel.multiplyScalar(Math.max(0, 1 - 1.18 * realDelta));
      s.rot.x += s.rotVel.x * realDelta;
      s.rot.y += s.rotVel.y * realDelta;
      s.rot.z += s.rotVel.z * realDelta;

      const curScale = s.scale * (1 - k * k);
      this.dummyObj.position.copy(s.pos);
      this.dummyObj.rotation.copy(s.rot);
      this.dummyObj.scale.setScalar(curScale);
      this.dummyObj.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummyObj.matrix);
    }

    if (dirtyShards) {
      this.shardMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public shatterSector(
    ring: PooledObstacleRing,
    sectorIndex: number,
    shaftAngle: number,
    rng: () => number,
  ): void {
    const sector = ring.sectorsData[sectorIndex];
    const slot = ring.sectorSlots[sectorIndex];
    if (!sector || !sector.intact) {
      return;
    }

    sector.intact = false;
    ring.shatteredAnyAmber = true;
    slot.amberMesh.visible = false;
    slot.amberOutline.visible = false;
    slot.amberHatch.visible = false;

    const shardCount = 26;
    const baseZ = ring.collider.z;
    const spin = ring.collider.spinAngle;

    const playerLocalAngle = normalizeAngle(PLAYER_WORLD_ANGLE - shaftAngle);
    const radialOutX = Math.cos(playerLocalAngle);
    const radialOutY = Math.sin(playerLocalAngle);
    const screenRightX = -radialOutY;
    const screenRightY = radialOutX;

    let spawned = 0;
    for (let i = 0; i < this.shards.length && spawned < shardCount; i += 1) {
      const shard = this.shards[i];
      if (shard.active) {
        continue;
      }

      const angle = spin + sector.startAngle + rng() * sector.sweepAngle;
      const radius =
        OBSTACLE_INNER_RADIUS + 0.35 + rng() * (OBSTACLE_OUTER_RADIUS - OBSTACLE_INNER_RADIUS - 0.5);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      const sideSign = spawned % 2 === 0 ? 1 : -1;
      const lateralBurst = (10.5 + rng() * 14.5) * sideSign;
      const liftBurst = (rng() - 0.42) * 10;

      shard.active = true;
      shard.life = 0;
      shard.maxLife = 0.5 + rng() * 0.3;
      shard.pos.set(cos * radius, sin * radius, baseZ + (rng() - 0.5) * 0.5);

      shard.vel.set(
        screenRightX * lateralBurst - radialOutX * liftBurst,
        screenRightY * lateralBurst - radialOutY * liftBurst,
        -(3 + rng() * 12) + (rng() < 0.35 ? 10 : 0),
      );
      shard.rot.set(rng() * TWO_PI, rng() * TWO_PI, rng() * TWO_PI);
      shard.rotVel.set(
        (rng() - 0.5) * 20,
        (rng() - 0.5) * 20,
        (rng() - 0.5) * 20,
      );
      shard.scale = 0.5 + rng() * 0.95;
      spawned += 1;
    }
  }

  private pickNextChunk(rng: () => number): void {
    const roll = rng();
    if (roll < 0.36) {
      this.currentChunk = 'amber_chain';
      this.chunkRemaining = rng() < 0.5 ? 2 : 3;
      this.chunkDirection = rng() < 0.5 ? -1 : 1;
    } else if (roll < 0.68) {
      this.currentChunk = 'spiral_corridor';
      this.chunkRemaining = 3;
      this.chunkDirection = rng() < 0.5 ? -1 : 1;
    } else if (roll < 0.88) {
      this.currentChunk = 'choice_split';
      this.chunkRemaining = 2;
      this.chunkDirection = rng() < 0.5 ? -1 : 1;
    } else {
      this.currentChunk = 'breather_gate';
      this.chunkRemaining = 1;
    }
  }

  private configureRing(
    ring: PooledObstacleRing,
    runElapsed: number,
    rng: () => number,
  ): void {
    const idx = this.spawnedCount;
    this.spawnedCount += 1;

    // 1. 计算基础间距 + 琥珀层后 1.35× 缓冲间距
    const spacingProgress = Math.min(1, idx / 60);
    const baseSpacing =
      RING_SPACING_START - (RING_SPACING_START - RING_SPACING_MIN) * spacingProgress;
    const actualSpacing =
      idx === 0
        ? 0
        : computeBufferedRingSpacing(
            baseSpacing,
            this.prevRingHadAmber,
            AMBER_POST_BUFFER_MULTIPLIER,
          );
    const z = idx === 0 ? this.nextSpawnZ : this.nextSpawnZ - actualSpacing;
    this.nextSpawnZ = z;

    // 2. 角度可达性约束：高速俯冲穿过层间距的时间 × 60% 最大旋转角速度
    const speedRamp = Math.min(MAX_BONUS_FALL_SPEED, runElapsed * 0.28);
    const maxDiveSpeed = (BASE_FALL_SPEED + speedRamp) * DIVE_SPEED_MULTIPLIER;
    const maxReachableSlots =
      idx === 0
        ? 0
        : computeMaxReachableSlotDelta(
            actualSpacing,
            maxDiveSpeed,
            KEYBOARD_MAX_TURN_SPEED,
            SLOT_ANGLE,
            0.6,
          );

    // 清空当前槽位可见性
    for (let s = 0; s < MAX_SECTORS_PER_RING; s += 1) {
      const slot = ring.sectorSlots[s];
      slot.solidMesh.visible = false;
      slot.solidWarningOutline.visible = false;
      slot.amberMesh.visible = false;
      slot.amberOutline.visible = false;
      slot.amberOutline.material = this.amberEdgeMaterial;
      slot.amberHatch.visible = false;
      ring.sectorsData[s].intact = false;
      ring.sectorsData[s].sweepAngle = 0;
    }

    let cursorSector = 0;
    let hasAmber = false;

    const addSector = (startSlot: number, spanSlots: number, kind: ObstacleSectorKind): void => {
      if (cursorSector >= MAX_SECTORS_PER_RING || spanSlots <= 0) return;
      const clampedSpan = Math.min(SHAFT_SIDES - 2, spanSlots);
      const normSlot = ((startSlot % SHAFT_SIDES) + SHAFT_SIDES) % SHAFT_SIDES;
      const startAngle = normSlot * SLOT_ANGLE;
      const sweepAngle = clampedSpan * SLOT_ANGLE;

      const data = ring.sectorsData[cursorSector];
      data.startAngle = startAngle;
      data.sweepAngle = sweepAngle;
      data.kind = kind;
      data.intact = true;

      const geomIdx = clampedSpan - 1;
      const slot = ring.sectorSlots[cursorSector];
      if (kind === 'solid') {
        slot.solidMesh.geometry = this.sectorGeometries[geomIdx];
        slot.solidMesh.rotation.z = startAngle;
        slot.solidMesh.visible = true;

        slot.solidWarningOutline.geometry = this.sectorEdgeGeometries[geomIdx];
        slot.solidWarningOutline.rotation.z = startAngle;
        slot.solidWarningOutline.visible = true;
      } else {
        hasAmber = true;
        slot.amberMesh.geometry = this.sectorGeometries[geomIdx];
        slot.amberMesh.rotation.z = startAngle;
        slot.amberMesh.visible = true;

        slot.amberOutline.geometry = this.sectorEdgeGeometries[geomIdx];
        slot.amberOutline.rotation.z = startAngle;
        slot.amberOutline.visible = true;

        slot.amberHatch.geometry = this.sectorHatchGeometries[geomIdx];
        slot.amberHatch.rotation.z = startAngle;
        slot.amberHatch.visible = true;
      }

      cursorSector += 1;
    };

    // 3. 微节奏片段（Chunk）拼接生成
    if (idx === 0) {
      // 开场引导层：正前方开阔缺口，仅上方有半圆混凝土墙建立纵深参照
      addSector(this.lastPassSlot + 3, 6, 'solid');
    } else {
      if (this.chunkRemaining <= 0) {
        this.pickNextChunk(rng);
      }
      this.chunkRemaining -= 1;

      if (this.currentChunk === 'amber_chain') {
        // 琥珀连撞段：前 3 层（idx 1..3）保持 0 偏移连击上手，后续仅做 ±1 槽位微偏
        const desiredShift = idx <= 3 ? 0 : rng() < 0.45 ? 0 : this.chunkDirection;
        const targetCenter = clampNextPassSlot(
          this.lastPassSlot,
          desiredShift,
          Math.min(1, maxReachableSlots),
          SHAFT_SIDES,
        );
        this.lastPassSlot = targetCenter;

        // 中心 3 槽位琥珀脆板（可俯冲直碎）+ 两侧宽裕安全逃生缺口（各 2 槽位）+ 对侧白墙
        addSector(targetCenter - 1, 3, 'amber');
        addSector(targetCenter + 4, 5, 'solid');
      } else if (this.currentChunk === 'spiral_corridor') {
        // 渐进旋转走廊：每层顺/逆时针稳步步进 1 槽位，营造丝滑压弯流
        const targetCenter = clampNextPassSlot(
          this.lastPassSlot,
          this.chunkDirection,
          maxReachableSlots,
          SHAFT_SIDES,
        );
        this.lastPassSlot = targetCenter;

        const gapSpan = 3;
        const gapStart = targetCenter - 1;
        addSector(gapStart + gapSpan, SHAFT_SIDES - gapSpan, 'solid');
      } else if (this.currentChunk === 'choice_split') {
        // 风险收益分叉层：可达安全缺口紧邻琥珀脆板捷径
        const desiredShift = Math.floor(rng() * 3) - 1;
        const targetCenter = clampNextPassSlot(
          this.lastPassSlot,
          desiredShift,
          maxReachableSlots,
          SHAFT_SIDES,
        );
        this.lastPassSlot = targetCenter;

        const gapSpan = 3;
        const amberSpan = 3;
        const solidSpan = SHAFT_SIDES - gapSpan - amberSpan;
        const gapStart = targetCenter - 1;
        addSector(gapStart + gapSpan, amberSpan, 'amber');
        addSector(gapStart + gapSpan + amberSpan, solidSpan, 'solid');
      } else {
        // 宽口缓冲层：4 槽位宽敞缺口给玩家喘息与校准节奏
        const targetCenter = clampNextPassSlot(
          this.lastPassSlot,
          0,
          maxReachableSlots,
          SHAFT_SIDES,
        );
        this.lastPassSlot = targetCenter;
        addSector(targetCenter + 2, 7, 'solid');
      }
    }

    // 25 秒后为非琥珀连撞段赋予温和自转角速度
    let spinSpeed = 0;
    if (runElapsed >= ROTATION_STAGE_SECONDS && this.currentChunk !== 'breather_gate') {
      const spinChance = Math.min(0.8, 0.5 + (runElapsed - ROTATION_STAGE_SECONDS) * 0.01);
      if (rng() < spinChance) {
        const dir = rng() < 0.5 ? -1 : 1;
        const extra = Math.min(0.2, (runElapsed - ROTATION_STAGE_SECONDS) * 0.005);
        spinSpeed = dir * (0.26 + rng() * 0.2 + extra);
      }
    }

    this.prevRingHadAmber = hasAmber;

    ring.collider.z = z;
    ring.collider.spinAngle = 0;
    ring.collider.active = true;
    ring.spinSpeed = spinSpeed;
    ring.passed = false;
    ring.hadIntactAmber = hasAmber;
    ring.shatteredAnyAmber = false;

    ring.group.position.z = z;
    ring.group.rotation.z = 0;
    ring.group.visible = true;
    ring.kineticIndicator.visible = spinSpeed !== 0;
  }

  public dispose(): void {
    for (let i = 0; i < this.sectorGeometries.length; i += 1) {
      this.sectorGeometries[i].dispose();
      this.sectorEdgeGeometries[i].dispose();
      this.sectorHatchGeometries[i].dispose();
    }
    this.kineticIndicatorGeom.dispose();
    this.solidMaterial.dispose();
    this.solidWarningEdgeMaterial.dispose();
    this.amberMaterial.dispose();
    this.amberEdgeMaterial.dispose();
    this.amberPulseEdgeMaterial.dispose();
    this.amberHatchMaterial.dispose();
    this.kineticMaterial.dispose();
    this.shardGeometry.dispose();
    this.shardMaterial.dispose();
  }
}
