import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

export type SfxKey = 'shatter1' | 'shatter2' | 'crash' | 'click' | 'restart';

export interface ConcreteTextureSet {
  diffuse: THREE.Texture;
  roughness: THREE.Texture;
  normal: THREE.Texture | null;
  source: 'cc0-polyhaven' | 'procedural-canvas';
}

export interface LoadedAssetBundle {
  concrete: ConcreteTextureSet;
  envMap: THREE.Texture;
  envSource: 'cc0-polyhaven-hdri' | 'procedural-room-env';
  audioBuffers: Record<SfxKey, ArrayBuffer | null>;
  loadedAudioCount: number;
  dispose: () => void;
}

export interface LoadProgressInfo {
  progress: number; // 0..1
  label: string;
}

const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

const TEXTURE_URLS = {
  diffuse: `${ASSET_BASE}textures/concrete_diff_1k.jpg`,
  roughness: `${ASSET_BASE}textures/concrete_rough_1k.jpg`,
  normal: `${ASSET_BASE}textures/concrete_nor_1k.jpg`,
} as const;

const HDRI_URL = `${ASSET_BASE}hdri/studio_small_08_1k.hdr`;

const AUDIO_URLS: Record<SfxKey, string> = {
  shatter1: `${ASSET_BASE}audio/shatter_glass_01.ogg`,
  shatter2: `${ASSET_BASE}audio/shatter_glass_02.ogg`,
  crash: `${ASSET_BASE}audio/crash_heavy.ogg`,
  click: `${ASSET_BASE}audio/ui_click.ogg`,
  restart: `${ASSET_BASE}audio/ui_restart.ogg`,
};

/**
 * 程序化降级：当网络或本地纹理加载失败时，用 Canvas 动态生成微噪点极简混凝土贴图（Diffuse + Roughness）。
 */
export function createProceduralConcreteTextures(maxAnisotropy = 4): ConcreteTextureSet {
  const size = 512;

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dCtx = diffCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (dCtx && rCtx) {
    // 浅灰混凝土底色 + 建筑模板接缝线 + 确定性微颗粒噪点
    dCtx.fillStyle = '#c9cdd3';
    dCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, size, size);

    let seed = 133791;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const diffImg = dCtx.getImageData(0, 0, size, size);
    const roughImg = rCtx.getImageData(0, 0, size, size);
    const dd = diffImg.data;
    const rd = roughImg.data;

    for (let y = 0; y < size; y += 1) {
      const seamY = y % 128 < 2 ? -14 : 0;
      for (let x = 0; x < size; x += 1) {
        const seamX = x % 256 < 2 ? -10 : 0;
        const grain = (rand() - 0.5) * 26;
        const streak = Math.sin(x * 0.04 + y * 0.012) * 5;
        const baseD = Math.max(0, Math.min(255, Math.round(202 + grain + streak + seamY + seamX)));
        const baseR = Math.max(0, Math.min(255, Math.round(195 - grain * 0.8 + seamY * 0.5)));

        const idx = (y * size + x) * 4;
        dd[idx] = baseD;
        dd[idx + 1] = baseD + 1;
        dd[idx + 2] = Math.min(255, baseD + 3);
        dd[idx + 3] = 255;

        rd[idx] = baseR;
        rd[idx + 1] = baseR;
        rd[idx + 2] = baseR;
        rd[idx + 3] = 255;
      }
    }

    dCtx.putImageData(diffImg, 0, 0);
    rCtx.putImageData(roughImg, 0, 0);
  }

  const diffuse = new THREE.CanvasTexture(diffCanvas);
  diffuse.colorSpace = THREE.SRGBColorSpace;
  diffuse.wrapS = THREE.RepeatWrapping;
  diffuse.wrapT = THREE.RepeatWrapping;
  diffuse.anisotropy = maxAnisotropy;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.anisotropy = maxAnisotropy;

  return {
    diffuse,
    roughness,
    normal: null,
    source: 'procedural-canvas',
  };
}

function configureTexture(
  texture: THREE.Texture,
  isColor: boolean,
  anisotropy: number,
): THREE.Texture {
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function loadTextureSafe(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
  anisotropy: number,
): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => resolve(configureTexture(tex, isColor, anisotropy)),
      undefined,
      () => resolve(null),
    );
  });
}

async function loadHdriEnvMap(
  renderer: THREE.WebGLRenderer,
  url: string,
): Promise<{ envMap: THREE.Texture; source: 'cc0-polyhaven-hdri' | 'procedural-room-env' }> {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  try {
    const loader = new RGBELoader();
    const hdrTexture = await new Promise<THREE.DataTexture>((resolve, reject) => {
      loader.load(url, resolve, undefined, reject);
    });
    hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
    const rt = pmrem.fromEquirectangular(hdrTexture);
    hdrTexture.dispose();
    pmrem.dispose();
    return { envMap: rt.texture, source: 'cc0-polyhaven-hdri' };
  } catch {
    // 自动降级：使用 Three.js 内置 RoomEnvironment 生成干净棚拍反射
    const roomEnv = new RoomEnvironment();
    const rt = pmrem.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    pmrem.dispose();
    return { envMap: rt.texture, source: 'procedural-room-env' };
  }
}

async function fetchAudioSafe(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/**
 * 并行加载本地 CC0 PBR 贴图、1K HDRI（PMREM 环境光）与 Kenney 音效包，
 * 汇报加载进度，并在任一资源失败时自动平滑降级。
 */
export async function loadAssetBundle(
  renderer: THREE.WebGLRenderer,
  onProgress?: (info: LoadProgressInfo) => void,
): Promise<LoadedAssetBundle> {
  const maxAnisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const texLoader = new THREE.TextureLoader();

  const totalUnits = 9; // 3 贴图 + 1 HDRI + 5 音效
  let completedUnits = 0;

  const markDone = (label: string): void => {
    completedUnits += 1;
    onProgress?.({
      progress: Math.min(1, completedUnits / totalUnits),
      label,
    });
  };

  onProgress?.({ progress: 0.04, label: 'SYNCING PBR & HDRI' });

  const diffPromise = loadTextureSafe(texLoader, TEXTURE_URLS.diffuse, true, maxAnisotropy).then(
    (res) => {
      markDone('CONCRETE DIFFUSE');
      return res;
    },
  );
  const roughPromise = loadTextureSafe(
    texLoader,
    TEXTURE_URLS.roughness,
    false,
    maxAnisotropy,
  ).then((res) => {
    markDone('CONCRETE ROUGHNESS');
    return res;
  });
  const norPromise = loadTextureSafe(texLoader, TEXTURE_URLS.normal, false, maxAnisotropy).then(
    (res) => {
      markDone('CONCRETE NORMAL');
      return res;
    },
  );
  const envPromise = loadHdriEnvMap(renderer, HDRI_URL).then((res) => {
    markDone('STUDIO HDRI PMREM');
    return res;
  });

  const audioEntries = (Object.keys(AUDIO_URLS) as SfxKey[]).map(async (key) => {
    const buf = await fetchAudioSafe(AUDIO_URLS[key]);
    markDone(`SFX · ${key.toUpperCase()}`);
    return [key, buf] as const;
  });

  const [diffTex, roughTex, norTex, envResult, resolvedAudio] = await Promise.all([
    diffPromise,
    roughPromise,
    norPromise,
    envPromise,
    Promise.all(audioEntries),
  ]);

  let concrete: ConcreteTextureSet;
  if (diffTex && roughTex) {
    concrete = {
      diffuse: diffTex,
      roughness: roughTex,
      normal: norTex,
      source: 'cc0-polyhaven',
    };
  } else {
    diffTex?.dispose();
    roughTex?.dispose();
    norTex?.dispose();
    concrete = createProceduralConcreteTextures(maxAnisotropy);
  }

  const audioBuffers: Record<SfxKey, ArrayBuffer | null> = {
    shatter1: null,
    shatter2: null,
    crash: null,
    click: null,
    restart: null,
  };
  let loadedAudioCount = 0;
  for (const [key, buf] of resolvedAudio) {
    audioBuffers[key] = buf;
    if (buf) loadedAudioCount += 1;
  }

  onProgress?.({ progress: 1, label: 'READY' });

  return {
    concrete,
    envMap: envResult.envMap,
    envSource: envResult.source,
    audioBuffers,
    loadedAudioCount,
    dispose: () => {
      concrete.diffuse.dispose();
      concrete.roughness.dispose();
      concrete.normal?.dispose();
      envResult.envMap.dispose();
    },
  };
}
