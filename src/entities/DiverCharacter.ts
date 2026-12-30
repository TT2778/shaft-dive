import * as THREE from 'three';
import { COLOR_AMBER, COLOR_VERMILION, PLAYER_ORBIT_RADIUS } from '../game/config';

const TRAIL_SEGMENTS = 14;
const DEATH_SHARD_COUNT = 26;

interface DeathShard {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  scale: number;
}

/**
 * 零 GC 半透明琥珀气流尾迹（预分配动态 BufferGeometry Ribbon）。
 */
class AirflowRibbon {
  public readonly mesh: THREE.Mesh;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geom: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly halfWidth: number;
  private readonly trailLength: number;

  constructor(halfWidth = 0.055, trailLength = 3.2) {
    this.halfWidth = halfWidth;
    this.trailLength = trailLength;

    const vertCount = TRAIL_SEGMENTS * 2;
    this.positions = new Float32Array(vertCount * 3);
    this.colors = new Float32Array(vertCount * 3);

    const indices: number[] = [];
    for (let i = 0; i < TRAIL_SEGMENTS - 1; i += 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    this.geom.setAttribute('position', posAttr);
    this.geom.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geom.setIndex(indices);

    // 预填顶点颜色渐隐梯度（头亮琥珀 -> 尾端衰减至黑，配合 AdditiveBlending 自然淡出）
    const headCol = new THREE.Color(COLOR_AMBER);
    for (let i = 0; i < TRAIL_SEGMENTS; i += 1) {
      const t = i / (TRAIL_SEGMENTS - 1);
      const fade = (1 - t) * (1 - t);
      for (let s = 0; s < 2; s += 1) {
        const idx = (i * 2 + s) * 3;
        this.colors[idx] = headCol.r * fade;
        this.colors[idx + 1] = headCol.g * fade;
        this.colors[idx + 2] = headCol.b * fade;
      }
    }

    this.mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geom, this.mat);
    this.mesh.frustumCulled = false;
  }

  public update(
    anchorX: number,
    anchorY: number,
    anchorZ: number,
    diveBlend: number,
    bankAngle: number,
    elapsed: number,
    sideSign: number,
  ): void {
    const visible = diveBlend > 0.04;
    this.mesh.visible = visible;
    if (!visible) return;

    this.mat.opacity = diveBlend * 0.56;
    const len = this.trailLength * (0.45 + diveBlend * 0.75);

    for (let i = 0; i < TRAIL_SEGMENTS; i += 1) {
      const t = i / (TRAIL_SEGMENTS - 1);
      const taper = 1 - t * 0.78;
      const hw = this.halfWidth * taper;

      // 气流尾迹沿 +Z（角色身后）拉出并随侧倾微摆
      const flutter = Math.sin(elapsed * 28 - t * 6.5 + sideSign) * 0.032 * t;
      const cx = anchorX + bankAngle * t * 0.42 + flutter;
      const cy = anchorY + t * 0.14;
      const cz = anchorZ + t * len;

      const idxL = i * 6;
      this.positions[idxL] = cx - hw;
      this.positions[idxL + 1] = cy;
      this.positions[idxL + 2] = cz;

      this.positions[idxL + 3] = cx + hw;
      this.positions[idxL + 4] = cy;
      this.positions[idxL + 5] = cz;
    }

    (this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.geom.dispose();
    this.mat.dispose();
  }
}

/**
 * 层次化多关节 Low-Poly 极简机能跳伞人偶（第三人称视觉定位锚点）。
 *
 * 结构：切面低模头盔 + 发光护目镜/背脊能量条 + 独立层级挂载的躯干、
 * 上臂/前臂、大腿/小腿（哑光冷白 + 炭黑机能配色），辅以锐利轮廓光与双肩琥珀气流尾迹。
 *
 * 4 态平滑姿态机：
 * 1. 常规下坠（Skydiving Pose）：腹朝井底平展、双臂微张屈肘、双腿自然分开微弯、冷白发光条；
 * 2. 俯冲穿刺（Bullet Dive Pose，0.12s 急速切换）：头朝下流线前倾、双臂后收紧贴、双腿并拢绷直、高亮琥珀发光条 + 双尾迹；
 * 3. 左右旋转（Banking）：随角速度向对应侧压弯 ±20°，松手阻尼回正；
 * 4. 撞碎冲刺抖动 / 撞墙低多边形碎片爆裂演出。
 */
export class DiverCharacter {
  public readonly group = new THREE.Group();

  private readonly poseRoot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly leftShoulder = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightShoulder = new THREE.Group();
  private readonly rightElbow = new THREE.Group();
  private readonly pelvisGroup = new THREE.Group();
  private readonly leftHip = new THREE.Group();
  private readonly leftKnee = new THREE.Group();
  private readonly rightHip = new THREE.Group();
  private readonly rightKnee = new THREE.Group();

  // 双肩气流尾迹锚点与丝带
  private readonly leftTrailAnchor = new THREE.Object3D();
  private readonly rightTrailAnchor = new THREE.Object3D();
  private readonly leftTrail: AirflowRibbon;
  private readonly rightTrail: AirflowRibbon;
  private readonly tempVecL = new THREE.Vector3();
  private readonly tempVecR = new THREE.Vector3();

  // 专属轮廓补光，确保在暗灰井壁与亮色琥珀前剪影始终清晰
  private readonly rimLight: THREE.PointLight;

  // 共享材质
  private readonly armorMaterial: THREE.MeshStandardMaterial;
  private readonly suitMaterial: THREE.MeshStandardMaterial;
  private readonly glowMaterial: THREE.MeshStandardMaterial;
  private readonly coolGlowColor = new THREE.Color(0xdbeeff);
  private readonly diveGlowColor = new THREE.Color(COLOR_AMBER);
  private readonly tempGlowColor = new THREE.Color();

  // 死亡碎片爆裂对象池（零 GC）
  private readonly shardGeometry: THREE.BufferGeometry;
  private readonly shardMaterial: THREE.MeshStandardMaterial;
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly deathShards: DeathShard[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly shardColor = new THREE.Color();

  private readonly geometries: THREE.BufferGeometry[] = [];

  // 姿态插值状态
  private divePoseBlend = 0;
  private bankAngle = 0;
  private shatterRecoil = 0;
  private isDead = false;

  constructor() {
    // 1. 哑光冷白机能装甲 + 炭黑紧身服 + 可变色能量发光条
    this.armorMaterial = new THREE.MeshStandardMaterial({
      color: 0xeff3f8,
      roughness: 0.36,
      metalness: 0.14,
      envMapIntensity: 0.95,
      flatShading: true,
    });

    this.suitMaterial = new THREE.MeshStandardMaterial({
      color: 0x1a1f28,
      roughness: 0.72,
      metalness: 0.1,
      envMapIntensity: 0.45,
      flatShading: true,
    });

    this.glowMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: this.coolGlowColor.clone(),
      emissiveIntensity: 1.05,
      roughness: 0.2,
      metalness: 0.05,
    });

    this.buildArticulatedBody();

    // 控制整体缩放，保证在第三人称镜头下占屏高 12%–15%，不遮挡前方缺口
    this.poseRoot.scale.setScalar(0.76);
    this.group.add(this.poseRoot);

    // 专属锐利背轮廓光（位于角色后上方偏侧，勾勒冷白装甲边缘）
    this.rimLight = new THREE.PointLight(0xdcebff, 14, 14, 1.6);
    this.rimLight.position.set(1.2, 1.4, 2.2);
    this.group.add(this.rimLight);

    // 双肩琥珀色半透明气流尾迹
    this.leftTrail = new AirflowRibbon(0.052, 3.4);
    this.rightTrail = new AirflowRibbon(0.052, 3.4);
    this.group.add(this.leftTrail.mesh, this.rightTrail.mesh);

    // 死亡碎片对象池
    this.shardGeometry = new THREE.OctahedronGeometry(0.16, 0);
    this.shardMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.38,
      metalness: 0.15,
      flatShading: true,
    });
    this.shardMesh = new THREE.InstancedMesh(
      this.shardGeometry,
      this.shardMaterial,
      DEATH_SHARD_COUNT,
    );
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardMesh.frustumCulled = false;

    const palette = [0xeff3f8, 0x1a1f28, COLOR_VERMILION];
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < DEATH_SHARD_COUNT; i += 1) {
      this.deathShards.push({
        active: false,
        life: 0,
        maxLife: 0.85,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: 1,
      });
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
      this.shardColor.setHex(palette[i % palette.length]);
      this.shardMesh.setColorAt(i, this.shardColor);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    if (this.shardMesh.instanceColor) {
      this.shardMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.shardMesh);

    this.reset(0);
  }

  private trackGeom<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private buildArticulatedBody(): void {
    // === 躯干与机能背甲 ===
    const chestGeom = this.trackGeom(new THREE.BoxGeometry(0.46, 0.52, 0.25));
    const chestMesh = new THREE.Mesh(chestGeom, this.suitMaterial);
    this.torsoGroup.add(chestMesh);

    // 切面冷白背甲（面对镜头的主轮廓）
    const backArmorGeom = this.trackGeom(new THREE.CylinderGeometry(0.24, 0.19, 0.48, 6));
    const backArmor = new THREE.Mesh(backArmorGeom, this.armorMaterial);
    backArmor.position.set(0, 0.02, 0.05);
    backArmor.scale.set(1.06, 1, 0.62);
    this.torsoGroup.add(backArmor);

    // 背脊发光能量条（极高辨识度的俯冲状态与剪影核心）
    const spineGeom = this.trackGeom(new THREE.BoxGeometry(0.065, 0.42, 0.05));
    const spineBar = new THREE.Mesh(spineGeom, this.glowMaterial);
    spineBar.position.set(0, 0.02, 0.185);
    this.torsoGroup.add(spineBar);

    // 左右肩甲与尾迹挂点
    const pauldronGeom = this.trackGeom(new THREE.OctahedronGeometry(0.135, 0));
    const leftPauldron = new THREE.Mesh(pauldronGeom, this.armorMaterial);
    leftPauldron.position.set(-0.29, 0.2, 0.03);
    leftPauldron.scale.set(1.05, 0.8, 0.9);
    const rightPauldron = leftPauldron.clone();
    rightPauldron.position.x = 0.29;
    this.torsoGroup.add(leftPauldron, rightPauldron);

    this.leftTrailAnchor.position.set(-0.31, 0.18, 0.1);
    this.rightTrailAnchor.position.set(0.31, 0.18, 0.1);
    this.torsoGroup.add(this.leftTrailAnchor, this.rightTrailAnchor);

    // === 切面低模头盔 + 环绕发光护目镜 ===
    this.headGroup.position.set(0, 0.36, 0);
    const neckGeom = this.trackGeom(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 6));
    const neckMesh = new THREE.Mesh(neckGeom, this.suitMaterial);
    neckMesh.position.set(0, -0.02, 0);
    this.headGroup.add(neckMesh);

    const helmetGeom = this.trackGeom(new THREE.IcosahedronGeometry(0.19, 0));
    const helmetMesh = new THREE.Mesh(helmetGeom, this.armorMaterial);
    helmetMesh.position.set(0, 0.13, 0);
    helmetMesh.scale.set(0.95, 1.05, 1.08);
    this.headGroup.add(helmetMesh);

    // 环绕式发光护目镜条（俯冲时头顶与两侧均清晰可见）
    const visorGeom = this.trackGeom(new THREE.CylinderGeometry(0.195, 0.195, 0.065, 8, 1, true));
    const visorMesh = new THREE.Mesh(visorGeom, this.glowMaterial);
    visorMesh.position.set(0, 0.14, -0.01);
    visorMesh.scale.set(0.96, 1, 1.06);
    this.headGroup.add(visorMesh);
    this.torsoGroup.add(this.headGroup);

    // === 上肢：独立肩关节 -> 上臂 -> 肘关节 -> 前臂 ===
    const upperArmGeom = this.trackGeom(new THREE.CylinderGeometry(0.07, 0.058, 0.32, 6));
    const forearmGeom = this.trackGeom(new THREE.CylinderGeometry(0.064, 0.05, 0.32, 6));
    const jointSphereGeom = this.trackGeom(new THREE.OctahedronGeometry(0.065, 0));

    const buildArm = (
      shoulderPivot: THREE.Group,
      elbowPivot: THREE.Group,
      sideX: number,
    ): void => {
      shoulderPivot.position.set(sideX * 0.28, 0.2, 0);
      const upper = new THREE.Mesh(upperArmGeom, this.suitMaterial);
      upper.position.set(0, -0.16, 0);
      shoulderPivot.add(upper);

      elbowPivot.position.set(0, -0.32, 0);
      const elbowJoint = new THREE.Mesh(jointSphereGeom, this.suitMaterial);
      const forearm = new THREE.Mesh(forearmGeom, this.armorMaterial);
      forearm.position.set(0, -0.16, 0);
      elbowPivot.add(elbowJoint, forearm);

      shoulderPivot.add(elbowPivot);
      this.torsoGroup.add(shoulderPivot);
    };

    buildArm(this.leftShoulder, this.leftElbow, -1);
    buildArm(this.rightShoulder, this.rightElbow, 1);

    // === 骨盆与下肢：独立髋关节 -> 大腿 -> 膝关节 -> 小腿/护胫靴 ===
    this.pelvisGroup.position.set(0, -0.31, 0);
    const pelvisGeom = this.trackGeom(new THREE.BoxGeometry(0.36, 0.16, 0.22));
    const pelvisMesh = new THREE.Mesh(pelvisGeom, this.suitMaterial);
    this.pelvisGroup.add(pelvisMesh);

    const thighGeom = this.trackGeom(new THREE.CylinderGeometry(0.088, 0.07, 0.38, 6));
    const shinGeom = this.trackGeom(new THREE.CylinderGeometry(0.072, 0.058, 0.4, 6));
    const bootGeom = this.trackGeom(new THREE.BoxGeometry(0.11, 0.09, 0.18));

    const buildLeg = (hipPivot: THREE.Group, kneePivot: THREE.Group, sideX: number): void => {
      hipPivot.position.set(sideX * 0.13, -0.06, 0);
      const thigh = new THREE.Mesh(thighGeom, this.suitMaterial);
      thigh.position.set(0, -0.19, 0);
      hipPivot.add(thigh);

      kneePivot.position.set(0, -0.38, 0);
      const kneeJoint = new THREE.Mesh(jointSphereGeom, this.armorMaterial);
      const shin = new THREE.Mesh(shinGeom, this.armorMaterial);
      shin.position.set(0, -0.2, 0);

      const boot = new THREE.Mesh(bootGeom, this.suitMaterial);
      boot.position.set(0, -0.4, -0.04);

      kneePivot.add(kneeJoint, shin, boot);
      hipPivot.add(kneePivot);
      this.pelvisGroup.add(hipPivot);
    };

    buildLeg(this.leftHip, this.leftKnee, -1);
    buildLeg(this.rightHip, this.rightKnee, 1);

    this.poseRoot.add(this.torsoGroup, this.pelvisGroup);
  }

  public reset(playerZ = 0): void {
    this.isDead = false;
    this.divePoseBlend = 0;
    this.bankAngle = 0;
    this.shatterRecoil = 0;
    this.poseRoot.visible = true;
    this.group.position.set(0, -PLAYER_ORBIT_RADIUS, playerZ);
    this.leftTrail.mesh.visible = false;
    this.rightTrail.mesh.visible = false;

    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < DEATH_SHARD_COUNT; i += 1) {
      this.deathShards[i].active = false;
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    this.applyPose(0, 0, 0);
  }

  /** 撞碎琥珀脆板瞬间的短促冲刺抖动与能量脉冲。 */
  public triggerShatterPulse(): void {
    this.shatterRecoil = 1.0;
  }

  /** 撞墙死亡瞬间炸裂为 26 块低多边形冷白/炭黑/朱红装甲碎片。 */
  public triggerDeathShatter(rng: () => number): void {
    if (this.isDead) return;
    this.isDead = true;
    this.poseRoot.visible = false;
    this.leftTrail.mesh.visible = false;
    this.rightTrail.mesh.visible = false;

    for (let i = 0; i < DEATH_SHARD_COUNT; i += 1) {
      const s = this.deathShards[i];
      s.active = true;
      s.life = 0;
      s.maxLife = 0.65 + rng() * 0.45;
      s.pos.set((rng() - 0.5) * 0.55, (rng() - 0.5) * 0.7, (rng() - 0.5) * 0.35);

      const angle = rng() * Math.PI * 2;
      const spread = 4.2 + rng() * 8.2;
      s.vel.set(
        Math.cos(angle) * spread,
        Math.sin(angle) * spread + 1.2,
        1.5 + rng() * 5.5, // 向镜头略微弹飞
      );
      s.rot.set(rng() * 6.28, rng() * 6.28, rng() * 6.28);
      s.rotVel.set((rng() - 0.5) * 20, (rng() - 0.5) * 20, (rng() - 0.5) * 20);
      s.scale = 0.65 + rng() * 1.1;
    }
  }

  /**
   * 每帧平滑驱动角色 4 态动作、发光条变色、无敌保护微闪与双肩气流尾迹。
   */
  public update(
    realDelta: number,
    elapsed: number,
    playerZ: number,
    isDiving: boolean,
    angularRate: number,
    graceRemaining: number,
  ): void {
    this.group.position.set(0, -PLAYER_ORBIT_RADIUS, playerZ);

    if (this.isDead) {
      this.updateDeathShards(realDelta);
      return;
    }

    // 0.12 秒急速切换跳伞平展 <-> 流线穿刺（时间常数 ~0.036s => 0.12s 达 ~96%）
    const targetDive = isDiving ? 1 : 0;
    this.divePoseBlend = THREE.MathUtils.lerp(
      this.divePoseBlend,
      targetDive,
      1 - Math.exp(-realDelta / 0.036),
    );

    // 左右旋转侧倾（±20° ≈ ±0.35 rad），松手后干脆阻尼回正
    const targetBank = THREE.MathUtils.clamp(-angularRate * 0.11, -0.35, 0.35);
    this.bankAngle = THREE.MathUtils.lerp(
      this.bankAngle,
      targetBank,
      1 - Math.exp(-realDelta * 14),
    );

    this.shatterRecoil *= Math.exp(-realDelta / 0.085);
    if (this.shatterRecoil < 0.005) this.shatterRecoil = 0;

    this.applyPose(elapsed, graceRemaining, realDelta);
  }

  private applyPose(elapsed: number, graceRemaining: number, _dt: number): void {
    const d = this.divePoseBlend;
    const flutter = (1 - d * 0.72) * 0.045; // 跳伞平展时高频气流微抖

    // 1. 整体俯仰与空气压弯
    // 跳伞平展：腹朝 -Z 井底、背朝镜头；流线穿刺：头朝 -Z 笔直穿刺
    const pitch = THREE.MathUtils.lerp(-0.34, -1.28, d);
    const hoverY = Math.sin(elapsed * 5.2) * 0.035 * (1 - d * 0.5);
    const recoilZ = -this.shatterRecoil * 0.24;

    this.poseRoot.position.set(0, hoverY, recoilZ);
    this.poseRoot.rotation.set(
      pitch + Math.sin(elapsed * 19) * flutter * 0.35,
      this.bankAngle * 0.25,
      this.bankAngle,
    );

    // 头部始终望向井底前方
    this.headGroup.rotation.set(THREE.MathUtils.lerp(0.36, 0.42, d), 0, 0);

    // 2. 双臂：跳伞平展微张屈肘 <-> 俯冲收拢紧贴身体后指
    const armOutZ = THREE.MathUtils.lerp(1.16, 0.14, d);
    const armBackX = THREE.MathUtils.lerp(-0.38, -0.14, d);
    const elbowBendZ = THREE.MathUtils.lerp(0.46, 0.04, d);
    const elbowBendX = THREE.MathUtils.lerp(-0.48, -0.05, d);
    const armWaveL = Math.sin(elapsed * 22) * flutter;
    const armWaveR = Math.cos(elapsed * 22 + 0.7) * flutter;

    this.leftShoulder.rotation.set(armBackX + armWaveL, 0, -armOutZ - this.bankAngle * 0.18);
    this.leftElbow.rotation.set(elbowBendX, 0, elbowBendZ);

    this.rightShoulder.rotation.set(armBackX + armWaveR, 0, armOutZ - this.bankAngle * 0.18);
    this.rightElbow.rotation.set(elbowBendX, 0, -elbowBendZ);

    // 3. 双腿：跳伞自然分开微弯 <-> 俯冲并拢绷直
    const hipSpreadZ = THREE.MathUtils.lerp(0.28, 0.03, d);
    const hipArchX = THREE.MathUtils.lerp(-0.24, 0.06, d);
    const kneeBendX = THREE.MathUtils.lerp(0.62, 0.05, d);
    const legWaveL = Math.sin(elapsed * 20 + 1.4) * flutter * 0.85;
    const legWaveR = Math.cos(elapsed * 20 + 2.1) * flutter * 0.85;

    this.leftHip.rotation.set(hipArchX + legWaveL, 0, -hipSpreadZ);
    this.leftKnee.rotation.set(kneeBendX, 0, 0);

    this.rightHip.rotation.set(hipArchX + legWaveR, 0, hipSpreadZ);
    this.rightKnee.rotation.set(kneeBendX, 0, 0);

    // 4. 发光条颜色与 160ms 无敌保护期高频闪烁
    this.tempGlowColor.copy(this.coolGlowColor).lerp(this.diveGlowColor, d);
    this.glowMaterial.emissive.copy(this.tempGlowColor);

    const graceFlash =
      graceRemaining > 0 ? 0.55 + 0.45 * Math.sin(elapsed * 68) : 0;
    this.glowMaterial.emissiveIntensity =
      1.05 + d * 0.82 + this.shatterRecoil * 0.75 + graceFlash * 0.65;

    // 轮廓光随俯冲微染暖琥珀，保持角色背脊与边沿锐利清晰
    this.rimLight.color.copy(this.tempGlowColor);
    this.rimLight.intensity = 13 + d * 7 + this.shatterRecoil * 8;

    // 5. 更新双肩气流尾迹（转换至 group 局部坐标）
    this.poseRoot.updateMatrixWorld(true);
    this.leftTrailAnchor.getWorldPosition(this.tempVecL);
    this.rightTrailAnchor.getWorldPosition(this.tempVecR);
    this.group.worldToLocal(this.tempVecL);
    this.group.worldToLocal(this.tempVecR);

    this.leftTrail.update(
      this.tempVecL.x,
      this.tempVecL.y,
      this.tempVecL.z,
      d,
      this.bankAngle,
      elapsed,
      -1,
    );
    this.rightTrail.update(
      this.tempVecR.x,
      this.tempVecR.y,
      this.tempVecR.z,
      d,
      this.bankAngle,
      elapsed,
      1,
    );
  }

  private updateDeathShards(realDelta: number): void {
    let dirty = false;
    for (let i = 0; i < DEATH_SHARD_COUNT; i += 1) {
      const s = this.deathShards[i];
      if (!s.active) continue;
      dirty = true;
      s.life += realDelta;
      if (s.life >= s.maxLife) {
        s.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.shardMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const k = s.life / s.maxLife;
      s.pos.addScaledVector(s.vel, realDelta);
      s.vel.multiplyScalar(Math.max(0, 1 - 1.5 * realDelta));
      s.rot.x += s.rotVel.x * realDelta;
      s.rot.y += s.rotVel.y * realDelta;
      s.rot.z += s.rotVel.z * realDelta;

      this.dummy.position.copy(s.pos);
      this.dummy.rotation.copy(s.rot);
      this.dummy.scale.setScalar(s.scale * (1 - k * k));
      this.dummy.updateMatrix();
      this.shardMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (dirty) {
      this.shardMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (let i = 0; i < this.geometries.length; i += 1) {
      this.geometries[i].dispose();
    }
    this.armorMaterial.dispose();
    this.suitMaterial.dispose();
    this.glowMaterial.dispose();
    this.leftTrail.dispose();
    this.rightTrail.dispose();
    this.shardGeometry.dispose();
    this.shardMaterial.dispose();
  }
}
