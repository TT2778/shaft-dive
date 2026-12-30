import * as THREE from 'three';
import type { ConcreteTextureSet } from '../assets/AssetBundle';
import {
  TWO_PI,
  normalizeAngle,
  type ObstacleRingCollider,
  type ObstacleSector,
  type ObstacleSectorKind,
} from '../core/collision';
import {
  COLOR_AMBER,
  COLOR_CONCRETE_WHITE,
  COLOR_VERMILION,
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

const MAX_SHARDS = 160;

/**
 * 构建与十二边形井壁严格贴合的扇形挤出几何体（局部角区间 [0, spanSlots * SLOT_ANGLE]），
 * 并对 ExtrudeGeometry UV 做建筑比例归一化，确保混凝土 PBR 纹理细节清晰不拉伸。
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
    bevelThickness: 0.06,
    bevelSize: 0.05,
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
 * 构建自转障碍层专用的朱红虚线外环，让玩家在远处就能清晰识别自转层。
 */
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
 * 障碍层与琥珀碎裂粒子对象池。
 * 视觉配色定调：建筑混凝土白灰 + 朱红边缘警示线（#E63946）+ 发光琥珀脆板（#FF9F1C）。
 * 仅琥珀脆板、碎裂晶石与朱红警示线超过 HDR 1.08 泛光阈值，混凝土保持锐利不发糊。
 */
export class ObstaclePool {
  public readonly group = new THREE.Group();
  public readonly rings: PooledObstacleRing[] = [];

  private readonly sectorGeometries: THREE.BufferGeometry[] = [];
  private readonly sectorEdgeGeometries: THREE.EdgesGeometry[] = [];
  private readonly kineticIndicatorGeom: THREE.BufferGeometry;

  private readonly solidMaterial: THREE.MeshStandardMaterial;
  private readonly solidWarningEdgeMaterial: THREE.LineBasicMaterial;
  private readonly amberMaterial: THREE.MeshPhysicalMaterial;
  private readonly amberEdgeMaterial: THREE.LineBasicMaterial;
  private readonly kineticMaterial: THREE.LineBasicMaterial;

  // 琥珀击碎碎片池（InstancedMesh，零 GC）
  private readonly shardGeometry: THREE.BufferGeometry;
  private readonly shardMaterial: THREE.MeshPhysicalMaterial;
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly shards: ShardInstance[] = [];
  private readonly dummyObj = new THREE.Object3D();

  private nextSpawnZ = -42;
  private spawnedCount = 0;
  private lastSafeCenterSlot = 9; // 9 * 30° = 270° (-π/2 玩家初始正下方)

  constructor() {
    for (let span = 1; span <= SHAFT_SIDES - 2; span += 1) {
      const geom = createSectorGeometry(span);
      this.sectorGeometries.push(geom);
      this.sectorEdgeGeometries.push(new THREE.EdgesGeometry(geom, 24));
    }

    this.kineticIndicatorGeom = createKineticIndicatorGeometry();

    // 1. 建筑混凝土白灰实体墙（无 HDR 自发光，保持建筑块面锐利不被 Bloom 过曝）
    this.solidMaterial = new THREE.MeshStandardMaterial({
      color: COLOR_CONCRETE_WHITE,
      roughness: 0.84,
      metalness: 0.04,
      envMapIntensity: 0.72,
    });

    // 朱红边缘警示线（#E63946，适度 HDR 提亮以触发选择性 Bloom 泛光）
    this.solidWarningEdgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(COLOR_VERMILION).multiplyScalar(1.65),
      toneMapped: false,
      transparent: true,
      opacity: 0.94,
    });

    // 2. 发光半透明琥珀脆板（#FF9F1C，HDR 自发光触发选择性 Bloom + 物理清漆玻璃反射）
    this.amberMaterial = new THREE.MeshPhysicalMaterial({
      color: COLOR_AMBER,
      emissive: new THREE.Color(COLOR_AMBER),
      emissiveIntensity: 1.48,
      roughness: 0.08,
      metalness: 0.02,
      ior: 1.52,
      reflectivity: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      specularIntensity: 1.0,
      specularColor: new THREE.Color(0xfff1cc),
      envMapIntensity: 2.35,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });

    this.amberEdgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(0xffd275).multiplyScalar(1.45),
      toneMapped: false,
      transparent: true,
      opacity: 0.95,
    });

    this.kineticMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(COLOR_VERMILION).multiplyScalar(1.75),
      toneMapped: false,
      transparent: true,
      opacity: 0.88,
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
        solidMesh.visible = false;
        solidWarningOutline.visible = false;
        amberMesh.visible = false;
        amberOutline.visible = false;
        ringGroup.add(solidMesh, solidWarningOutline, amberMesh, amberOutline);
        sectorSlots.push({ solidMesh, solidWarningOutline, amberMesh, amberOutline });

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

    // 预分配琥珀低多边形晶石碎片池（#FF9F1C，HDR 自发光配合选择性 Bloom）
    this.shardGeometry = new THREE.OctahedronGeometry(0.3, 0);
    this.shardMaterial = new THREE.MeshPhysicalMaterial({
      color: COLOR_AMBER,
      emissive: new THREE.Color(COLOR_AMBER),
      emissiveIntensity: 1.75,
      roughness: 0.1,
      metalness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 2.2,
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

  /** 将加载完成的混凝土 PBR 贴图应用到白灰实体障碍扇形墙。 */
  public applyConcreteTextures(textures: ConcreteTextureSet): void {
    this.solidMaterial.map = textures.diffuse;
    this.solidMaterial.roughnessMap = textures.roughness;
    this.solidMaterial.normalMap = textures.normal;
    if (textures.normal) {
      this.solidMaterial.normalScale.set(0.58, 0.58);
    }
    this.solidMaterial.color.setHex(COLOR_CONCRETE_WHITE);
    this.solidMaterial.roughness = 0.88;
    this.solidMaterial.needsUpdate = true;
  }

  public reset(rng: () => number): void {
    this.nextSpawnZ = -42;
    this.spawnedCount = 0;
    this.lastSafeCenterSlot = 9;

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

  public update(
    gameplayDelta: number,
    realDelta: number,
    playerZ: number,
    runElapsed: number,
    rng: () => number,
  ): void {
    const recycleZ = playerZ + 10;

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
      s.vel.multiplyScalar(Math.max(0, 1 - 1.15 * realDelta));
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

  /**
   * 击碎琥珀脆板：从对象池释放 26 块琥珀色低多边形碎片，
   * 沿镜头左右两侧（切向侧爆）并迎着镜头方向掠过两侧视野，营造强烈穿刺爽感。
   */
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

    const shardCount = 26;
    const baseZ = ring.collider.z;
    const spin = ring.collider.spinAngle;

    // 计算当前玩家位置在 worldGroup 局部坐标系中的切向（对应屏幕左右两侧）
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

      // 交替向镜头左侧与右侧剧烈爆散，避免挡住中心前方障碍视野
      const sideSign = spawned % 2 === 0 ? 1 : -1;
      const lateralBurst = (9.5 + rng() * 14.5) * sideSign;
      const liftBurst = (rng() - 0.38) * 11;

      shard.active = true;
      shard.life = 0;
      shard.maxLife = 0.52 + rng() * 0.32;
      shard.pos.set(cos * radius, sin * radius, baseZ + (rng() - 0.5) * 0.5);

      // Z 方向轻微滞后或回弹，使碎片在高速下坠时从镜头两侧呼啸掠过
      shard.vel.set(
        screenRightX * lateralBurst - radialOutX * liftBurst,
        screenRightY * lateralBurst - radialOutY * liftBurst,
        -(4 + rng() * 14) + (rng() < 0.35 ? 10 : 0),
      );
      shard.rot.set(rng() * TWO_PI, rng() * TWO_PI, rng() * TWO_PI);
      shard.rotVel.set(
        (rng() - 0.5) * 20,
        (rng() - 0.5) * 20,
        (rng() - 0.5) * 20,
      );
      shard.scale = 0.55 + rng() * 1.1;
      spawned += 1;
    }
  }

  private configureRing(
    ring: PooledObstacleRing,
    runElapsed: number,
    rng: () => number,
  ): void {
    const idx = this.spawnedCount;
    this.spawnedCount += 1;

    const spacingProgress = Math.min(1, idx / 55);
    const spacing =
      RING_SPACING_START - (RING_SPACING_START - RING_SPACING_MIN) * spacingProgress;
    const z = idx === 0 ? this.nextSpawnZ : this.nextSpawnZ - spacing;
    this.nextSpawnZ = z;

    for (let s = 0; s < MAX_SECTORS_PER_RING; s += 1) {
      const slot = ring.sectorSlots[s];
      slot.solidMesh.visible = false;
      slot.solidWarningOutline.visible = false;
      slot.amberMesh.visible = false;
      slot.amberOutline.visible = false;
      ring.sectorsData[s].intact = false;
      ring.sectorsData[s].sweepAngle = 0;
    }

    const shift = idx === 0 ? 0 : Math.floor(rng() * 7) - 3;
    const safeCenter =
      (((this.lastSafeCenterSlot + shift) % SHAFT_SIDES) + SHAFT_SIDES) % SHAFT_SIDES;
    this.lastSafeCenterSlot = safeCenter;

    let cursorSector = 0;
    let hasAmber = false;

    const addSector = (startSlot: number, spanSlots: number, kind: ObstacleSectorKind): void => {
      if (cursorSector >= MAX_SECTORS_PER_RING || spanSlots <= 0) {
        return;
      }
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
      }

      cursorSector += 1;
    };

    if (idx === 0) {
      addSector(safeCenter + 3, 6, 'solid');
    } else if (idx === 1) {
      addSector(safeCenter - 1, 3, 'amber');
      addSector(safeCenter + 4, 5, 'solid');
    } else {
      const roll = rng();
      if (roll < 0.42) {
        const gapSpan = idx < 10 ? 3 : 2;
        const amberSpan = 3;
        const solidSpan = SHAFT_SIDES - gapSpan - amberSpan;
        const gapStart = safeCenter - Math.floor(gapSpan * 0.5);
        addSector(gapStart + gapSpan, amberSpan, 'amber');
        addSector(gapStart + gapSpan + amberSpan, solidSpan, 'solid');
      } else if (roll < 0.72) {
        const gapSpan = 2;
        const gapStart = safeCenter - 1;
        addSector(gapStart + gapSpan, 4, 'solid');
        addSector(gapStart + gapSpan + 4, 2, 'amber');
        addSector(gapStart + gapSpan + 6, 4, 'solid');
      } else if (roll < 0.88) {
        const gapStart = safeCenter - 1;
        addSector(gapStart + 2, 3, 'solid');
        addSector(gapStart + 5, 4, 'amber');
        addSector(gapStart + 9, 3, 'solid');
      } else {
        const gapSpan = idx < 14 ? 3 : 2;
        const gapStart = safeCenter - Math.floor(gapSpan * 0.5);
        addSector(gapStart + gapSpan, SHAFT_SIDES - gapSpan, 'solid');
      }
    }

    let spinSpeed = 0;
    if (runElapsed >= ROTATION_STAGE_SECONDS) {
      const spinChance = Math.min(0.85, 0.55 + (runElapsed - ROTATION_STAGE_SECONDS) * 0.01);
      if (rng() < spinChance) {
        const dir = rng() < 0.5 ? -1 : 1;
        const extra = Math.min(0.24, (runElapsed - ROTATION_STAGE_SECONDS) * 0.006);
        spinSpeed = dir * (0.28 + rng() * 0.22 + extra);
      }
    }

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
    }
    this.kineticIndicatorGeom.dispose();
    this.solidMaterial.dispose();
    this.solidWarningEdgeMaterial.dispose();
    this.amberMaterial.dispose();
    this.amberEdgeMaterial.dispose();
    this.kineticMaterial.dispose();
    this.shardGeometry.dispose();
    this.shardMaterial.dispose();
  }
}
