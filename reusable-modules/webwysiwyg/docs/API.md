# WebWYSIWYG API

下文相对路径以模块目录为基准。符号及字段名以源码为准，保留历史拼写。依赖外部服务的入口由宿主注入。

## 编辑模型

| 接口 | 行为 |
| --- | --- |
| `LedProject.create()`、`LedProject.fromJson(document)`、`project.toJson()` | 创建、恢复或快照工程文档 |
| `new EditorSession(project?)` | 初始化当前屏幕、节目、选区与撤销历史。默认项目携带一块屏幕及其初始节目 |
| `session.subscribe(listener)`、`session.getSnapshot()` | 订阅编辑、选区等变化。快照是递增修订号，可交给 React `useSyncExternalStore` |
| `session.addScreen(name, width, height)`、`session.addFrame(name?)`、`session.addTask(kind)` | 在当前选区上下文创建原生对象。后两项使用当前屏幕和节目 |
| `session.selectScreen(screen)`、`session.selectFrame(frame)`、`session.selectTask(task, additive = false)` | 切换已有对象，或按标志更新多选 |
| `session.transact(label, action, { coalesceKey, coalesceMs }?)` | 同步合并编辑，失败时恢复文档与位置，重复键可合并撤销历史 |
| `session.resize(bounds, task = session.task)`、`session.undo()`、`session.redo()` | 受屏幕边界与锁定约束的尺寸位置调整，以及原生历史 |
| `session.load(project)`、`session.saved()` | 更换工程并重置历史，或在保存确认后更新修改基线 |

节目是 `ProgramFrame`，其 `tasks` 构成绘制顺序。内容类型为 `File`、`Text`、`WordArt`、`Table`、`DateTime`、`Timer`、`Sensor`、`Weather`。位置大小使用 `{ x, y, width, height }`，原点在左上，单位是屏幕逻辑像素。屏幕模型单边上限 16384，渲染同时限制总面积为 16777216。事务内可使用 `task.bounds`、`task.name`、`task.rtf` 等原生属性。撤销、回滚或重新加载后重新从会话按 ID 取对象。

`plainTextToRtf(text, { font, size, color, background, bold, italic, underline, align })` 和 `runsToRtf(runs)` 使用 `rtf.js` 定义的文字属性。字号为逻辑像素，颜色用 CSS 十六进制，富文本在保存时以 RTF 保存。底层原生颜色数字通过 `toColorRef('#rrggbb')` 转成 `0x00BBGGRR`。

## 编辑页和画布

`XStudioEditor` 位于 `src/pages/ICreateEditor.jsx`，使用 React Router。支持本机 `?projectId=<id>`、服务器 `?serverProjectId=<id>`、新建 `?new=1` 及工程预览 `?preview=1`。错误 ID 不回退至无关草稿。

`ICreateCanvas({ session, assets, onEdit, onContext, onEscape, preview = false, zoom, onZoom, onScaleChange, onStatus, onFiles, onMediaPaths, grid = false, led = false })` 使用同一会话。缩放比例 1 表示 100%，0 请求适应视口。拖动与命中测试先经 `canvasGeometry.js` 换算为逻辑像素。网格、灯珠、选框和缩放是工作台显示选项。素材通过文件与资产路径回调交给宿主。

`Inspector({ session, assets, onImportFiles, onStatus, onEdit, layout })` 消费同一会话，如果抽取为自定义布局，入口仍需订阅会话修订并把编辑标记交给保存流程。

## 渲染和导出

| 接口 | 输入和返回 |
| --- | --- |
| `renderFrame(canvasOrContext, frame, screen, settings = {})` | 结果为 `{ warnings, duration }`。Canvas 保持屏幕逻辑宽高。支持 `assets`、`preview`、`time`（秒）、`playing`、`now`（Date）、`boundsOverrides` 与 `onError` |
| `await exportFramePng(frame, screen, options?)` | 逻辑分辨率 PNG `Blob`。等待素材就绪，遇到渲染失败或工程切换时抛错 |
| `inspectPlaybackExport(screen, assets)` | 检查播放导出的阻塞项 |
| `await exportPlaybackPackage(screen, assets, { signal, onProgress }?)` | 所选屏幕已启用节目，返回 `{ blob, warnings }`，使用 JSON ZIP v1 |

预览模式根据 `time` 计算入场、分页、停留、出场等。普通编辑视图显示静态内容。动态日期和计时文字由实际配置、时间和数据驱动。播放包包括 `playlist.json`、`Res.lib`、报告和所引用视频。静态文字、艺术字和表格可栅格化为图像，动态文字使用字形覆盖率资源。二进制结构见 [播放包格式](PLAYBACK-FORMAT.md)。工程切换或卸载时调用 `releaseRendererMedia()` 并释放工程持有的素材 URL。

## 工程、素材和浏览器存储

`await importProjectPackage(blobOrText)` 返回 `{ name, document, project, assets }`。文件为 UTF-8 的 `.xstudio` 或 `.json`，外层为 `{ format: "xstudio.project", version: 1, name, document, assets? }`。内部 `document` 是 `{ v: 1, s, d }` 节点/字符串字典。可以使用 `exportProjectJson(project, name?)` 仅导出文档，或用 `await exportProjectPackage(project, assets, name?)` 保存原始素材。包的大小上限为 512 MiB，节点解码限制由 `documentJson.js` 实施。

素材用 `createMediaAsset(file, path?)` 创建，包含原始 `Blob`、路径/别名、ID 和对象 URL。导入后的 Map 以素材 ID 为键。使用 `resolveMediaAsset(path, assets)` 查找，歧义的短文件名不会自动匹配。持有者在项目切换时调用 `releaseAssets(assets)`。

`listProjects()`、`loadProject(id)`、`saveProject({ id, name, project, assets, expectedSaveToken, ownerTenantId, ... })` 与 `deleteProject(id)` 在宿主来源的 IndexedDB 事务中运行。编辑已保存工程时，将读取时的 `saveToken` 作为 `expectedSaveToken` 回传。项目目录与恢复路径使用租户归属筛选。导出的可编辑包保留内容和素材，其服务器绑定只存于本地记录。

```js
import { importProjectPackage, releaseAssets } from './src/components/icreate/storage.js';
import { renderFrame, releaseRendererMedia } from './src/components/icreate/renderer.js';

const { project, assets } = await importProjectPackage(file);
const [screen] = project.screens;
// 素材异步解码，重复绘制可让就绪的素材进入下一次刷新。
const handle = setInterval(() => renderFrame(canvas, screen.frames[0], screen, { assets }), 200);

// 在宿主卸载预览或切换工程时清理。
function dispose() {
  clearInterval(handle);
  releaseRendererMedia();
  releaseAssets(assets);
}
```

## 服务器节目管理

`createServerProjectClient(http, { captureAuth, assertAuth })` 接受 Axios 风格的传输层。它要求宿主校验当前租户与身份，演示使用隔离的本地身份。连接 XFlow 时，HTTP 基址是 `/api/v1`，生产环境应配置 HTTPS 以支持 Web Crypto 校验。

| 访问方法 | 路径和参数 |
| --- | --- |
| `list(includeDeleted?)` | GET `/studio/projects` |
| `save({ id, expectedVersion, name, document, assets, auth, signal, assertCurrent })` | PUT `/studio/projects/{id}`，multipart 中的 `package`、`name`、`expectedVersion`、`screenCount`、`frameCount`、`taskCount` |
| `load(id, auth?)` | GET 工程元数据，再 GET `/studio/projects/{id}/package` 下载 Blob |
| `remove(id, expectedVersion)` | DELETE 工程，版本号作为查询参数 |
| `revisions(id)`、`restore(id, expectedVersion, revision?)` | GET `/revisions`、POST `/restore` 或 `/revisions/{version}/restore` |

JSON HTTP 响应以 `data` 封装业务体。工程元数据至少有 `id`、整数 `version`、正整数字节数 `size`、64 位十六进制 `sha256`。XFlow 服务端的 ID 使用 GUID。新建写入使用预期版本 0，成功版本应比预期版本增加 1。下载用 `X-Studio-Sha256` 和 `X-Studio-Version` 对应元数据，并校验 Blob 内容。409 保留本机编辑并报告冲突。对于提交结果不确定的操作，先查询工程及版本历史，再决定是否重试。

## XMate 宿主扩展

`STUDIO_CAPABILITIES` 包含原生动作的参数 schema，例如创建屏幕、创建内容、排版、字体测量、配色、设计检查和预览。`studioBridge.getContext()` 读取活跃编辑器的带修订上下文，`studioBridge.executeBatch({ batchId, token, editorId, expectedRevision, calls }, { signal })` 执行校验后的批次。宿主提供实际 AI 会话、登录权限、天气数据和请求取消。批次在编辑器、身份或修订失效时拒绝继续。批次结果里的保存和导出状态沿用现有流程核验。
