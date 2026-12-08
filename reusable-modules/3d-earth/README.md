# 3D Earth

从 XFlow 登录页提取的 Three.js 粒子地球。保留青色大陆点阵、蓝色海浪、经纬网、大气光晕和星点连线。桌面端支持自动旋转、鼠标跟随与拖拽惯性，适合放在登录页或其他页面的背景层。

![3D Earth 在浏览器中的实际效果](screenshots/particle-earth.png)

## 实现方案

`src/scene.js` 使用登录页原有的近似大陆轮廓、粒子采样、图层参数和 GLSL 着色器。陆地根据经纬度扫描填充，海洋按剩余区域采样。两组点随地球旋转，着色器通过时间参数更新海浪和光晕。外层星点和连线构成独立背景。

`src/index.js` 添加透明 Canvas，根据宿主容器计算相机视口，按帧更新时间、旋转和惯性。销毁时停止动画、移除监听与尺寸观察、释放 WebGL 资源并移除 Canvas。航拍地理精度和国家边界不在近似轮廓的数据范围内。

## 平台与依赖

- JavaScript ESM，浏览器运行时需要 **WebGL 2**、`ResizeObserver` 和 `requestAnimationFrame`。
- 唯一运行时依赖为 `three@0.182.0`，沿用 XFlow 的版本。Three.js 使用 MIT 许可证，由 npm 提供。
- 演示使用 Node.js 20+ 和 Vite。静态资源由源码内置的轮廓和着色器生成，运行时无需联网取地图、纹理或 API Key。
- 宿主提供一个有确定宽高、已定位的元素和背板色。演示使用 XFlow 的深色背景 `#0a0e1a`。画布透明且不捕获点击，宿主表单或内容可放在上层。

## 公共接口

`mountEarth3D(container: HTMLElement, options?): () => void` 同步挂载，返回可重复调用的清理函数。WebGL 2 初始化失败时抛错，由宿主显示备用背景。使用触屏时视觉动画仍可播放，手势交给宿主。

| 参数 | 默认值 | 行为 |
| --- | --- | --- |
| `animate` | 跟随挂载时的 `prefers-reduced-motion` | `false` 静态绘制，容器变更时重绘 |
| `interactive` | `true` | 动画开启时，允许容器内的鼠标或笔移动与拖拽影响地球 |
| `ignorePointerWithin` | 未设置 | 传入 CSS 选择器，忽略命中该元素或其后代的指针事件，例如 `[data-earth-ignore]` |

## 接入示例

把 `src/index.js` 和 `src/scene.js` 一起放进目标项目，并安装 `three@0.182.0`。在组件挂载后调用，在组件卸载时执行返回的清理函数。

```html
<div id="earth" style="position: relative; height: 480px; overflow: hidden; background: #0a0e1a;"></div>
```

```js
import { mountEarth3D } from './3d-earth/src/index.js';

const cleanup = mountEarth3D(document.querySelector('#earth'), {
  ignorePointerWithin: '[data-earth-ignore]',
});
// SPA 路由切换或销毁宿主时执行 cleanup()。
```

React 可在 `useEffect` 中挂载，用 `return cleanup` 在组件卸载时释放。页面要保护表单区域的鼠标操作时，在表单容器加 `data-earth-ignore`。

## 验证

在模块目录执行以下命令启动演示。浏览器应显示自动旋转的粒子地球。窄容器中，球体可随视口的可见范围裁切。

```sh
npm ci
npm run dev
```

Windows 上用 Node.js 26.7.0 执行 `npm run build` 通过。在 Edge 的 WebGL 2 软件渲染环境核对了动画帧、指针拖拽、减少动态效果时的静态画面、容器缩放和卸载释放。截图出自独立演示。

源自 XFlow 当前工作区 `frontend/src/pages/Login.jsx` 的地球场景。
