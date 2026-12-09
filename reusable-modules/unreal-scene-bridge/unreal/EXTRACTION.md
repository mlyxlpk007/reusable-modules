# Unreal 子模块抽取说明

本目录来自 Sports Digital Twin 的实际场馆呈现链路。保留 `SportsTwinRuntime`
插件名、UE 类名及现有 HTTP 字段以便追溯和兼容；模块在库中的名称是
`unreal-scene-bridge`。它不是体育规则引擎，也不是将所有 Actor 自动联网的框架。

## 文件闭合范围

- `SportsTwinRuntimeModule.cpp`、`SportsTwinRuntime.Build.cs`、`.uplugin`：模块入口和引擎依赖。
- `SportsTwinCameraDirectorActor.h/.cpp`：摄像机注册/心跳、PTZ、Program 选择、GPU 多画面、Pixel Streaming 2、Program 到场景 LED。
- `SportsTwinRuntimeSubsystem.h/.cpp`、`SportsTwinTypes.h`：场景状态、视觉参数、图片下载、原始 RGBA 帧、Blueprint 委托。
- `SportsTwinScoreboardDisplay.h/.cpp`：帧上屏、材质参数、多面/环形映射参数、滚动控制参数、可选时钟/比分显示兼容层。
- `SportsTwinDisplayComponent.h/.cpp`：给已有网格材质设置 LED 光学参数和 `CanvasTexture`。
- `SportsTwinMappingPackage.h/.cpp`：可选的 STMP V1 离线映射包读取；摄像机和普通平面屏运行不依赖该包。
- `Shaders/SportsTwinLedPixel.ush`：已有 LED 子像素光学函数，由模块映射到 `/Plugin/SportsTwinRuntime`。
- `SportsTwinSceneBindings.h/.cpp`：从原 GameMode 中摘取的灯光基准缩放、动态场景贴图适配。只操作显式指定的灯光/表面。

没有携带球队、NBA/SportVU 数据、比赛规则、人物/篮球/观众动作控制器、原 GameMode、
商业场馆网格、Logo/照片、关卡、UE 引擎源码、已编译 DLL、缓存或第三方前端二进制。
`FSportsTwinGameState` 及几个历史屏体 ID 仍是兼容展示字段，不在 UE 判罚、计分或生成业务事件。

## 抽取副本中的小范围适配

1. `.uplugin` 显示名为 Unreal Scene Bridge；去掉没有调用的 USDImporter 插件依赖和 AnimationCore 模块依赖。
2. `ProgramLedTargetDisplayId`、`ProgramLedWidth`、`ProgramLedHeight` 替代原有 `scoreboard-ad`、1024×1024 固定目标，默认值保持原行为。请在 Play 前配置。
3. Director `BeginPlay` 将 `ServerUrl` 传给 RuntimeSubsystem，避免摄像机控制与屏体接入不同后台。
4. `ASportsTwinScoreboardDisplay::BaseLedMaterial` 允许宿主提供基础材质；没有提供时继续沿用目标网格上的材质和历史计时屏材质路径。
5. 新增 `ASportsTwinSceneBindings`，无需复制带人物与球场耦合的 GameMode 即可让视觉参数作用于所选灯光和表面。
6. 多画面启动日志尺寸改为使用实际的 2 列 × 3 行常量。源代码合成逻辑本来就是 2×3；旧日志曾错误打印 3×2。

## 真实调用链

### 控制与视频分离

Web/宿主把控制写入 HTTP 后台。Director 以 250 ms 轮询导播状态和 Program-LED 路由，
以 50 ms 轮询 PTZ 队列；UE 内 SceneCapture 生成 Program 和五个固定机位 + 玩家主视角。
PTZ 只调整对应 CameraActor，Program 不调用 `SetViewTarget`，因此玩家键盘鼠标控制仍属于宿主。

六个预览 RT 经渲染线程 `RHICmdList.CopyTexture` 合成一张 2×3 RT，再用
`UE::PixelStreaming2::CreateVideoProducerRenderTarget` 交给引擎编码。
Program 是独立 RT/Streamer。默认目标分别为 1280×1080/30 FPS、1920×1080/60 FPS；
实际帧率受宿主帧率、GPU 渲染、编码和网络条件限制。

Program-LED 路由开启时，在同一个 UE 进程内把 Program RT 绘制到目标 LED RT，
按目标尺寸等比缩放并留黑边，然后经 `SetProgramTexture` 改变屏体材质的纹理输入。
这条路径不经过浏览器解码或 CPU 像素回读，也不从独立媒体服务器拉回 RTP。
Program capture 隐藏被推流的目标屏组件，防止递归视频反馈；其他观察视角仍可看到该屏。

### 图片节目与优先级

RuntimeSubsystem 注册显示器后，每 500 ms 拉取 `/api/v1/led/{id}/frame`。
请求带 `X-Known-Revision` 和 `X-Known-Epoch`；响应 `X-Frame-Epoch` 表示后台进程代次，
同代次只接受更高 revision，不同代次允许 revision 从头开始。
`X-Frame-Width`、`X-Frame-Height` 必须为正，正文必须正好是 width × height × 4 的 RGBA8。
收到后转为 BGRA 上传 `PF_B8G8R8A8` RT，通知屏体。

已接收的节目不会因为长时间没有新 revision 或收到普通状态刷新而被比分备用绘制覆盖。
Program 开启时只覆盖最终显示纹理，后台节目 RT 继续更新；关闭后恢复最新节目。
“立即播放”是否解除 Program，由宿主的路由仲裁决定。此插件没有自行推断 Cue/手动操作优先级。

### 场景灯光/表面

`GET /api/v1/arena/visual-settings` → `OnVisualSettingsUpdated` →
`ASportsTwinSceneBindings::ApplyVisualSettings` → 每个指定灯光的启动基准强度 ×
`clamp(lightBrightnessScale, 0, 2)`。不会扫描并改写整个关卡的灯光。
历史字段 `courtTextureUrl` 经过异步图片下载后广播 `OnCourtTextureUpdated`，Bindings 把
纹理赋给指定网格材质的 `SurfaceTextureParameter`（默认 `SurfaceTexture`）。
名称保留兼容性，目标表面不必是篮球场。

## 宿主必须提供的内容

- UE 5.8 C++ 工程，启用 PixelStreaming2；编译模块依赖见 Build.cs。没有将 Epic SDK/编码器源码复制到库中。
- 具备所需图形与编码支持的本机 GPU/RHI、引擎 Pixel Streaming 运行组件。
- 一个 PlayerController/PlayerCameraManager，作为主视角；一个 Director Actor。
- 五个 CameraActor 或 CineCameraActor，标签分别为 `cam-ue-wide`、`cam-ue-close`、
  `cam-ue-baseline`、`cam-ue-top`、`cam-ue-sideline`。可以由宿主摆放；`bCreateMissingCameras=false`
  时不会偷偷创建。如果使用 `true`，保留的篮球馆坐标只是示例默认位置。
- 屏体网格/材质，至少有纹理参数 `CanvasTexture`。建议直接给 `TargetMesh`，
  `TargetMeshLabel` 是历史编辑器便利查找，打包项目不应依赖 Actor Label。
- HTTP 控制后台、鉴权和网络配置。示例使用 `http://127.0.0.1:10009`，避免误接原工程 9999 后台。
- Pixel Streaming signalling：开发可用引擎自带服务（默认 player 8889、streamer 8888）；
  独立部署时关闭 `bLaunchEmbeddedSignallingServer`，设置 `PixelStreamingSignallingUrl`。
  SFU/TURN/ICE、HTTPS/WSS、身份与访问控制由宿主部署，不是这个模块新实现的媒体服务器。
- 浏览器端使用匹配 UE 5.8 的官方 Pixel Streaming 前端依赖；本目录不包含第三方构建包。

## 最小场景生成

在独立示例工程编译插件后，执行 `Scripts/create_demo_scene.py`。脚本仅创建
`/Game/SceneBridgeDemo/SceneBridgeDemo` 及同目录材质，使用引擎内置 Plane/Cube/Sphere。
已有同名地图或有未保存地图时拒绝覆盖。新建五个带标签机位、玩家出生点、一个 1024×1024
LED 接收器、显式灯光/表面绑定。运行时打开该地图并 Play；Director 的 `server_url` 为 10009。

示例材质是普通 Unlit 纹理屏，支持 `CanvasTexture`/`IntensityScale`，并做了原控制器亮度标尺归一化。
它用于验证连接和内容切换，不代表完整 LED 子像素、透明像素、多面和曲面效果。
完整光学函数已保留在 `.ush`，宿主需按自己的 UV/网格生成对应材质。历史计时屏默认
`/Game/Venue/Displays/...` 资源没有打包；要启用它们请显式提供 `BaseLedMaterial` 等对应资源。

## 已知边界及待验证内容

- 沿用的 `ApplyProgramCamera` 接收 `transition` 和 `durationMs`，但当前只切换 RT 来源并请求关键帧；**没有实现 AUTO 画面溶解**。
- PTZ 队列采用 `afterRevision`，没有 epoch。HTTP 宿主重启清零队列后，需重启 UE 播放会话或让宿主持久化修订序号；LED 帧的 epoch 恢复机制不等同于 PTZ 恢复。
- 固定机位预览 Capture 的 FOV 在注册时设置，原逻辑没有持续同步 PTZ 变焦后的 FOV；Program 会读新 Camera FOV。平移/俯仰因为 Capture 附着 Camera 正常跟随，预览变焦需宿主后续补同步。
- `sports-program`、`sports-multiview` 是当前固定 streamer ID；多场景/多 UE 进程应由宿主隔离 signalling 或扩展 ID 配置。
- 普通 JPEG 备用图路径仍使用 CPU ReadPixels/编码并经 HTTP 上传；实时 Program/Multiview 路径用引擎 GPU producer。不要把整个模块描述为所有路径完全零拷贝。
- Camera Capture 保留来源工程的 +0.20163386 EV 补偿（约 +15%）；它是源项目视觉校准，不是通用相机色彩标准。
- API 接收成功、signalling 启动成功、媒体已到浏览器、LED 已应用是不同状态。当前 UE 没有对 Program-LED 路由发送应用 ACK。
- 带日期/比分/时钟的备用显示仅消费宿主数据，用户若不需要，设 `bDrawScoreboardFallback=false`。
- 保留了场馆特定显示 ID 对分辨率、滚动及镜像的兼容映射；新宿主应使用自有 ID 和显式属性。
- 本次抽取的构建与最小调用结果由模块根 README 的“验证”段记录；不把源项目历史构建或截图当成跨项目实时串流验收。Windows Editor 路径之外的 Linux、Shipping/cooked、云端 ICE/SFU 和多客户端负载仍需目标平台验证。
