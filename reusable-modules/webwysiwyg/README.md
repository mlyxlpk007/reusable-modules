# WebWYSIWYG

从 XFlow 的 XStudio（`/content/studio`）提取的 Web LED 节目编辑器。它以屏幕逻辑像素为单位组织节目和内容窗口，支持在画布上排版、拖拽、缩放与对齐，编辑文字和素材，预览节目播放，并导出可编辑工程和播放资源。

![XStudio 合成节目编辑工作台](screenshots/01-workbench.png)

[灯珠模拟与像素网格](screenshots/02-led-pixels.png) · [节目播放预览](screenshots/03-playback.png) · [示例工程](examples/reference.xstudio) · [给 AI 的复用指南](docs/AI-HANDOFF.md)

## 实现方案

`src/pages/ICreateEditor.jsx` 是完整编辑页。它把节目树、画布和属性面板绑定到同一个 `EditorSession`。编辑结果沿 `LedProject → LedScreen → ProgramFrame → ProgramTask` 保存。Canvas 2D 在屏幕逻辑分辨率渲染，再按编辑视口缩放。节目预览重新使用同一套渲染器执行时间、分页与效果。

| 文件 | 职责 |
| --- | --- |
| `src/components/icreate/model.js`、`documentJson.js` | 原生节目模型、事务与历史、紧凑 JSON |
| `Canvas.jsx`、`canvasGeometry.js`、`workspaceLayout.js` | 画布、屏幕坐标转换、网格、灯珠、面板布局 |
| `Inspector.jsx`、`Dialogs.jsx`、`WorkspaceMedia.jsx`、`icreate.css` | 属性、富文本、素材、交互与样式 |
| `renderer.js`、`rtf.js`、`nativeTextLayout.js`、`dynamicGlyphs.js`、`exporter.js` | 字形、素材、静态/动态渲染、播放资源输出 |
| `storage.js`、`projectCatalog.js`、`serverProjectClient.js` | 本机工程、恢复与并发控制、可注入 HTTP 的服务器工程客户端 |
| `studioCapabilities.js`、`studioBridge.js` | 可供 XMate 使用的原生能力描述与批处理适配 |

## 平台与依赖

模块提供可移植源码和运行示例。浏览器端采用 React 18、React Router 6、Canvas 2D、IndexedDB、标准 DOM、Blob 与 Web Crypto。依赖和版本由 `package-lock.json` 锁定。示例使用 Node.js 20+、Vite、Tailwind CSS 3 和 Lucide。字体、GIF/视频解码支持取决于宿主浏览器与操作系统。

示例使用一个合成工程和浏览器本地存储。换用目标系统时，可接入宿主的语言状态、登录与租户、节目管理 API 和 AI 入口。当前范围是通用 LED 广告屏节目编辑，实际控制器下发和设备播放器由目标系统提供。

## 公共接口

接入整页时使用 `XStudioEditor`。只复用渲染时可用 `importProjectPackage(file)` 载入工程，调用 `renderFrame(canvas, frame, screen, { assets })`。导出使用 `exportFramePng`、`exportProjectPackage` 或 `exportPlaybackPackage`。真实签名、JSON、单位、资源生命周期和服务器协议见 [API 说明](docs/API.md)。

## 接入示例

在模块目录执行以下命令，打开终端显示的地址。默认载入 `Pixel Lab Reference`，它有一块 192 × 64 的 LED 屏和两个节目。URL 可加 `?lang=zh-CN` 查看中文界面，或加 `?new=1` 从空白工程开始。

```sh
npm ci
npm run dev
```

目标项目可沿用 [示例入口](demo/main.jsx) 的路由、[宿主适配示例](demo/host.jsx) 和 [Vite 别名](vite.config.mjs)。如需命令行重新生成合成样例，运行 `npm run fixture`。

## 验证

- Windows、Node.js 26.7.0 上执行 `npm test`，11 组通过。覆盖画布坐标和布局、节目读写和并发冲突、字体渲染与播放包、双语及示例工程 PNG 输出。
- 执行 `npm run build`，独立示例生产构建成功。
- 在隔离的 Edge 中打开内置工程，核对素材像素、选中窗口、拖动与撤销、灯珠和网格切换、预览及换页。三张截图来自这次浏览器验证。
- 设备端应对目标播放器单独核对格式、定时、字体资源和视频解码。

来源为 XFlow 的 XStudio 工作区快照，保留核心编辑源码与选定的原始测试。示例入口、宿主替身、样例与文档为本模块添加。
