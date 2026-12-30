# 深井穿刺（SHAFT DIVE）

一款基于 **Vite + TypeScript + Three.js** 打造的轻 3D 街机网页小游戏，兼容 PC 键鼠与手机触屏。

- **在线试玩**：https://tt2778.github.io/shaft-dive/

## 操作方式

- **PC 端**：`A / D` 或 `← / →` 旋转深井；按住 `Space` 或鼠标左键触发 **5x 俯冲穿刺**；`Esc / P` 暂停。
- **手机触屏**：单指左右滑动跟手旋转；双指按屏或按住右下角「俯冲 5x」触控区触发俯冲。

## 核心玩法

- **混凝土实体扇形墙**（朱红警示边缘）：任意速度撞击即死，极贴近边缘穿过触发 `+50 险过`。
- **发光琥珀脆板**：普通速度撞击即死，俯冲状态下撞上则直接击碎爆散，触发 45ms 顿帧、五声音阶连击与高额得分。
- **25 秒自转阶段**：存活 25 秒后，新生成的障碍层开始缓慢自转。

## 本地开发

```bash
npm install
npm run dev     # 本地预览 http://127.0.0.1:5188/
npm test        # 运行纯数学碰撞判定单元测试
npm run build   # TypeScript 校验 + 生产打包
```

## CC0 / OFL 素材致谢

- PBR 混凝土贴图与棚拍 HDRI：[Poly Haven](https://polyhaven.com/)（CC0）
- 玻璃碎裂、撞击与界面音效：[Kenney Audio Packs](https://kenney.nl/assets/category:Audio)（CC0）
- 字体：`Space Grotesk`、`JetBrains Mono`、`Noto Sans SC`（OFL）
