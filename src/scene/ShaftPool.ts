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
    uvs.push(u0, 0, u1, 0, u1, uvScaleV, u0, uvScaleV);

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
 * 采用三阶明暗灰阶交替井段（深炭灰 / 建筑中灰 / 浅岩灰），显著增强高速下坠时的空间纵深与速度节奏。
 */
export class ShaftPool {
  public readonly group = new THREE.Group();

  private readonly segments: THREE.Group[] = [];
  private readonly wallGeometry: THREE.BufferGeometry;
  private readonly ribGeometry: THREE.BufferGeometry;
  private readonly wallMaterials: THREE.MeshStandardMaterial[];
  private readonly ribMaterial: THREE.LineBasicMaterial;
  private readonly accentRibMaterial: THREE.LineBasicMaterial;

  private readonly baseRibColor = new THREE.Color(0x414957);
  private readonly diveRibColor = new THREE.Color(COLOR_AMBER);
  private readonly baseAccentColor = new THREE.Color(0x6b7585);
  private readonly diveAccentColor = new THREE.Color(0xffbe55);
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

    // 三阶环段明暗灰阶交替材质
    this.wallMaterials = [
      new THREE.MeshStandardMaterial({
        color: 0x1f242c,
        roughness: 0.94,
        metalness: 0.05,
        envMapIntensity: 0.35,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x2d3440,
        roughness: 0.88,
        metalness: 0.07,
        envMapIntensity: 0.45,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x3b4452,
        roughness: 0.84,
        metalness: 0.08,
        envMapIntensity: 0.52,
      }),
    ];

    this.ribMaterial = new THREE.LineBasicMaterial({
      color: this.baseRibColor.clone(),
      transparent: true,
      opacity: 0.4,
    });
    this.accentRibMaterial = new THREE.LineBasicMaterial({
      color: this.baseAccentColor.clone(),
      transparent: true,
      opacity: 0.72,
    });

    for (let i = 0; i < SHAFT_SEGMENT_COUNT; i += 1) {
      const seg = new THREE.Group();
      const matIdx = i % 3;
      const wall = new THREE.Mesh(this.wallGeometry, this.wallMaterials[matIdx]);
      const ribs = new THREE.LineSegments(
        this.ribGeometry,
        i % 3 === 0 ? this.accentRibMaterial : this.ribMaterial,
      );
      seg.add(wall, ribs);
      this.segments.push(seg);
      this.group.add(seg);
    }

    this.reset(0);
  }

  /** 应用 1K 混凝土 PBR 贴图并保持三阶明暗建筑纵深层次。 */
  public applyConcreteTextures(textures: ConcreteTextureSet): void {
    const tints = [0x2a303a, 0x3b4351, 0x4f5868];
    for (let i = 0; i < this.wallMaterials.length; i += 1) {
      const mat = this.wallMaterials[i];
      mat.map = textures.diffuse;
      mat.roughnessMap = textures.roughness;
      mat.normalMap = textures.normal;
      if (textures.normal) {
        mat.normalScale.set(0.45, 0.45);
      }
      mat.color.setHex(tints[i]);
      mat.needsUpdate = true;
    }
  }

  public reset(startZ = 0): void {
    // 起点延伸至 +16，覆盖第三人称后置相机视野后方
    const startOffset = SHAFT_SEGMENT_LENGTH * 2;
    for (let i = 0; i < this.segments.length; i += 1) {
      const z = startZ + startOffset - i * SHAFT_SEGMENT_LENGTH;
      this.segments[i].position.z = z;
    }
    this.frontMostZ = startZ + startOffset - (this.segments.length - 1) * SHAFT_SEGMENT_LENGTH;
    this.setDiveIntensity(0);
  }

  public update(playerZ: number, diveBlend: number): void {
    const recycleThreshold = playerZ + SHAFT_SEGMENT_LENGTH * 2.4;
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
    this.tempColor.copy(this.baseRibColor).lerp(this.diveRibColor, t * 0.65);
    this.ribMaterial.color.copy(this.tempColor);
    this.ribMaterial.opacity = 0.36 + t * 0.28;

    this.tempColor.copy(this.baseAccentColor).lerp(this.diveAccentColor, t * 0.8);
    this.accentRibMaterial.color.copy(this.tempColor);
    this.accentRibMaterial.opacity = 0.62 + t * 0.28;
  }

  public dispose(): void {
    this.wallGeometry.dispose();
    this.ribGeometry.dispose();
    for (let i = 0; i < this.wallMaterials.length; i += 1) {
      this.wallMaterials[i].dispose();
    }
    this.ribMaterial.dispose();
    this.accentRibMaterial.dispose();
  }
}
