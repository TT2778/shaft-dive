import * as THREE from 'three';
import type { ConcreteTextureSet } from '../assets/AssetBundle';
import {
  COLOR_AMBER,
  SHAFT_RADIUS,
  SHAFT_SEGMENT_COUNT,
  SHAFT_SEGMENT_LENGTH,
  SHAFT_SIDES,
  SLOT_ANGLE,
} from '../game/config';

/**
 * 创建与十二边形离散槽位完全对齐的深井内壁 BufferGeometry（含无拉伸建筑 UV）。
 */
function createPolygonWallGeometry(
  radius: number,
  length: number,
  sides: number,
): THREE.BufferGeometry {
  const halfLen = length * 0.5;
  const chordWidth = 2 * radius * Math.sin(SLOT_ANGLE * 0.5);
  const uvScaleU = chordWidth / 4.2;
  const uvScaleV = length / 4.2;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < sides; i += 1) {
    const a0 = i * SLOT_ANGLE;
    const a1 = (i + 1) * SLOT_ANGLE;
    const x0 = Math.cos(a0) * radius;
    const y0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius;
    const y1 = Math.sin(a1) * radius;

    const mid = (a0 + a1) * 0.5;
    const nx = -Math.cos(mid);
    const ny = -Math.sin(mid);

    const baseVertex = i * 4;
    positions.push(
      x0, y0, halfLen,
      x1, y1, halfLen,
      x1, y1, -halfLen,
      x0, y0, -halfLen,
    );

    for (let v = 0; v < 4; v += 1) {
      normals.push(nx, ny, 0);
    }

    const u0 = (i % 2) * uvScaleU;
    const u1 = u0 + uvScaleU;
    uvs.push(
      u0, 0,
      u1, 0,
      u1, uvScaleV,
      u0, uvScaleV,
    );

    indices.push(
      baseVertex, baseVertex + 2, baseVertex + 1,
      baseVertex, baseVertex + 3, baseVertex + 2,
    );
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * 创建单段深井的极简结构线框（接缝十二边形肋环 + 12 条纵向导轨线）。
 */
function createShaftRibsGeometry(
  radius: number,
  length: number,
  sides: number,
): THREE.BufferGeometry {
  const r = radius - 0.03;
  const halfLen = length * 0.5;
  const positions: number[] = [];

  for (let i = 0; i < sides; i += 1) {
    const a0 = i * SLOT_ANGLE;
    const a1 = (i + 1) * SLOT_ANGLE;
    const x0 = Math.cos(a0) * r;
    const y0 = Math.sin(a0) * r;
    const x1 = Math.cos(a1) * r;
    const y1 = Math.sin(a1) * r;

    positions.push(x0, y0, -halfLen, x1, y1, -halfLen);
    positions.push(x0, y0, halfLen, x0, y0, -halfLen);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/**
 * 十二边形建筑混凝土深井对象池。
 * 采用建筑冷灰混凝土交替壁面，保持漫反射低于 Bloom 阈值（确保不泛白过曝），
 * 仅在 DIVE 俯冲时让结构肋线平滑过渡至琥珀金（#FF9F1C）。
 */
export class ShaftPool {
  public readonly group = new THREE.Group();

  private readonly segments: THREE.Group[] = [];
  private readonly wallGeometry: THREE.BufferGeometry;
  private readonly ribGeometry: THREE.BufferGeometry;
  private readonly darkWallMaterial: THREE.MeshStandardMaterial;
  private readonly lightWallMaterial: THREE.MeshStandardMaterial;
  private readonly ribMaterial: THREE.LineBasicMaterial;
  private readonly accentRibMaterial: THREE.LineBasicMaterial;

  private readonly baseRibColor = new THREE.Color(0x444c59);
  private readonly diveRibColor = new THREE.Color(COLOR_AMBER);
  private readonly baseAccentColor = new THREE.Color(0x6d7787);
  private readonly diveAccentColor = new THREE.Color(0xffc05c);
  private readonly tempColor = new THREE.Color();

  private frontMostZ = 0;

  constructor() {
    this.wallGeometry = createPolygonWallGeometry(
      SHAFT_RADIUS,
      SHAFT_SEGMENT_LENGTH,
      SHAFT_SIDES,
    );
    this.ribGeometry = createShaftRibsGeometry(
      SHAFT_RADIUS,
      SHAFT_SEGMENT_LENGTH,
      SHAFT_SIDES,
    );

    this.darkWallMaterial = new THREE.MeshStandardMaterial({
      color: 0x262b33,
      roughness: 0.92,
      metalness: 0.06,
      envMapIntensity: 0.45,
    });
    this.lightWallMaterial = new THREE.MeshStandardMaterial({
      color: 0x343b46,
      roughness: 0.86,
      metalness: 0.08,
      envMapIntensity: 0.55,
    });

    this.ribMaterial = new THREE.LineBasicMaterial({
      color: this.baseRibColor.clone(),
      transparent: true,
      opacity: 0.42,
    });
    this.accentRibMaterial = new THREE.LineBasicMaterial({
      color: this.baseAccentColor.clone(),
      transparent: true,
      opacity: 0.72,
    });

    for (let i = 0; i < SHAFT_SEGMENT_COUNT; i += 1) {
      const seg = new THREE.Group();
      const wall = new THREE.Mesh(
        this.wallGeometry,
        i % 2 === 0 ? this.darkWallMaterial : this.lightWallMaterial,
      );
      const ribs = new THREE.LineSegments(
        this.ribGeometry,
        i % 4 === 0 ? this.accentRibMaterial : this.ribMaterial,
      );
      seg.add(wall, ribs);
      this.segments.push(seg);
      this.group.add(seg);
    }

    this.reset(0);
  }

  /** 应用 1K 混凝土 PBR 贴图至深井壁面。 */
  public applyConcreteTextures(textures: ConcreteTextureSet): void {
    const mats = [this.darkWallMaterial, this.lightWallMaterial];
    for (let i = 0; i < mats.length; i += 1) {
      const mat = mats[i];
      mat.map = textures.diffuse;
      mat.roughnessMap = textures.roughness;
      mat.normalMap = textures.normal;
      if (textures.normal) {
        mat.normalScale.set(0.45, 0.45);
      }
      mat.color.setHex(i === 0 ? 0x373e49 : 0x4b5361);
      mat.needsUpdate = true;
    }
  }

  public reset(startZ = 0): void {
    const startOffset = SHAFT_SEGMENT_LENGTH;
    for (let i = 0; i < this.segments.length; i += 1) {
      const z = startZ + startOffset - i * SHAFT_SEGMENT_LENGTH;
      this.segments[i].position.z = z;
    }
    this.frontMostZ = startZ + startOffset - (this.segments.length - 1) * SHAFT_SEGMENT_LENGTH;
    this.setDiveIntensity(0);
  }

  public update(playerZ: number, diveBlend: number): void {
    const recycleThreshold = playerZ + SHAFT_SEGMENT_LENGTH * 1.6;
    for (let i = 0; i < this.segments.length; i += 1) {
      const seg = this.segments[i];
      if (seg.position.z > recycleThreshold) {
        this.frontMostZ -= SHAFT_SEGMENT_LENGTH;
        seg.position.z = this.frontMostZ;
      }
    }
    this.setDiveIntensity(diveBlend);
  }

  public setDiveIntensity(diveBlend: number): void {
    const t = THREE.MathUtils.clamp(diveBlend, 0, 1);
    this.tempColor.copy(this.baseRibColor).lerp(this.diveRibColor, t * 0.72);
    this.ribMaterial.color.copy(this.tempColor);
    this.ribMaterial.opacity = 0.38 + t * 0.32;

    this.tempColor.copy(this.baseAccentColor).lerp(this.diveAccentColor, t * 0.88);
    this.accentRibMaterial.color.copy(this.tempColor);
    this.accentRibMaterial.opacity = 0.64 + t * 0.32;
  }

  public dispose(): void {
    this.wallGeometry.dispose();
    this.ribGeometry.dispose();
    this.darkWallMaterial.dispose();
    this.lightWallMaterial.dispose();
    this.ribMaterial.dispose();
    this.accentRibMaterial.dispose();
  }
}
