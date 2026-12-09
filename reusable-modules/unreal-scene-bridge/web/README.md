# 浏览器导播与视频监看示例

这是 `unreal-scene-bridge` 的最小浏览器接入示例。`console.js` 沿用原工程
`director-v2.js` 的真实 REST 路由和官方 Pixel Streaming URL 参数；
`pixel-stream-player.js` 抽取现役同源 iframe 状态桥。不收录已停用的
自写 SDP/ICE 客户端 `sports-twin-webrtc.js`。

## 依赖与启动

仅需要静态文件服务、现代浏览器、模块配套控制 API，以及与 UE 端匹配的
Epic Pixel Streaming Infrastructure。HTML 不引入第三方 CDN 或前端框架。
不要通过 `file://` 打开：iframe 状态桥依赖相同 HTTP(S) Origin。

先从本机 UE 安装准备官方前端，不安装新依赖：

```powershell
powershell -File web/prepare-frontend.ps1 -UnrealRoot '<your-UE-root>'
```

脚本读取相对位置：

```text
Engine/Plugins/Media/PixelStreaming2/Resources/WebServers/SignallingWebServer/www/player.js
Engine/Plugins/Media/PixelStreaming2/Resources/WebServers/LICENSE.md
Engine/Plugins/Media/PixelStreaming2/Resources/WebServers/DOWNLOAD_VERSION
```

然后将整个 `web` 目录（包含生成的 `vendor` 文件）作为网站静态目录提供，
或挂载在宿主网站的子路径。打开 `index.html`。模块控制示例的启动与静态
文件挂载方式以 `../control/README.md` 为准。

`config.js` 的 `apiBase` 默认为同源，`signallingUrl` 留空时使用页面主机的
`ws(s)://<host>:8889`。部署方可以填写独立 API 和媒体信令地址，也可通过
页面“连接设置”临时覆盖。独立 API 部署需由宿主配置允许的 CORS Origin；
HTTPS 页面对应 HTTPS API 和 WSS 信令。示例不提供登录、身份或设备权限系统。

## 两路视频与控制接口

始终只建立两个播放器 iframe：

- `sports-multiview`：UE 内合成的两列三行六路视频，浏览器用六个点击区选择预监。
- `sports-program`：独立 Program 输出。

每秒刷新控制状态只更新文字与按钮。视频 iframe 的 `src` 只在初始化或手动
应用连接设置时设置，不会随状态轮询、切换台或 PTZ 操作反复重连。

| 操作 | 请求 | 参数 |
| --- | --- | --- |
| 读取导播状态 | `GET /api/v1/media/director` | 返回 `currentProgram/currentPreview/revision` 等 |
| 选择预监 | `POST /api/v1/media/director/preview` | `{ "sourceId": "cam-ue-wide" }` |
| 立即切换 | `POST /api/v1/media/director/cut` | `{ "sourceId": "cam-ue-wide" }` |
| 自动切换 | `POST /api/v1/media/director/auto` | `{ "sourceId": "cam-ue-close", "durationMs": 1000 }` |
| 读取 LED 直播路由 | `GET /api/v1/media/director/program-led` | 返回 `enabled/displayId/revision` |
| 开关 Program→LED | `PUT /api/v1/media/director/program-led` | `{ "enabled": true }` |
| PTZ | `POST /api/v1/cameras/{cameraId}/ptz` | `panDeltaDegrees/tiltDeltaDegrees/zoomDeltaMm/reset` |

默认六路 ID 与 UE 示例标签一致。`cam-ue-main` 来自玩家视角，不提供云台按钮；
其他五路支持 2° 平移/俯仰步进、3 mm 焦距步进和复位。修改摄像机标签/编码布局时，
必须同步修改 `config.js` 的顺序，点击区不会自动重新排列 GPU 合成画面。

浏览器把 `MouseInput/KeyboardInput/TouchInput/GamepadInput` 全部设为 `false`，
反向控制仅通过 REST。iframe 状态消息同时校验 Origin、发送窗口和 Streamer ID。

LED 操作成功仅表示后台接受请求；本协议没有 UE 应用 ACK，因此页面明确显示
“已请求”，实际画面应在 UE 中确认。视频由 UE 的 GPU Program 纹理直接映射到
LED，而不是由浏览器抓帧回传。屏幕节目优先级由控制模块决定：开启直播覆盖当前
节目，手动立即发布成功可夺回屏幕，普通自动节目不会抢直播；停止直播恢复最新节目。

AUTO 保留原控制契约；当前抽取的 UE 实现是在指定时长后切换，不是真正的
交叉淡化（dissolve）。按钮不在浏览器合成视频，也不应被理解为已提供平滑转场。

## 第三方来源与版本

此源码模块不提交 Epic 的编译产物。上游为
[EpicGamesExt/PixelStreamingInfrastructure](https://github.com/EpicGamesExt/PixelStreamingInfrastructure)。
`prepare-frontend.ps1` 原样复制本机 Epic `LICENSE.md`，不另行替换许可声明。
抽取时本机官方许可文件包含 `Copyright Epic Games, Inc.` 与 MIT 授权文字。

抽取环境为 UE 5.8，但其中 `DOWNLOAD_VERSION` 实际是 `UE5.7-0.1.2`；
既有项目 `player-ue58.js` 与该安装的 `player.js` SHA-256 相同：
`11319a9373b55d6a8b2d1419bfc1615c47c4bac6fd6f4ee0ab715c83950f42a6`。
部署应使用与所用 UE PixelStreaming2 插件匹配的官方前端；不能仅依据文件名宣称
它来自 UE5.8 专用发布版本。准备脚本会记录本次实际版本及哈希。

## 验证范围

本次对 `config.js`、`console.js`、`pixel-stream-player.js` 执行了 `node --check`；
PowerShell 准备脚本使用解析器检查语法，未安装 npm 包或启动现有体育平台后台。
接口路径、字段、官方 URL 参数与源工程代码及本机官方配置源码逐项核对。
新示例尚未完成浏览器→独立控制示例→UE→LED 的端到端人工验证，也未验证远端 ICE/TURN。

人工最小闭环：准备前端→启动控制示例与 UE→两个播放器出现动态图像→选择广角
并 CUT→Program 改变→点击 LED 输出→确认场景广告屏显示 Program→手动发布静态
帧确认夺回屏幕。此过程中预监与 Program 的媒体连接应持续保留。
