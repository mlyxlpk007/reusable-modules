# 3D 场景数据与视频交互桥（unreal-scene-bridge）

将 Web/后台控制信号接到 Unreal Engine 场景中的相机、LED 材质、灯光与表面贴图，同时将 UE 相机画面输出到浏览器。来自 Sports Digital Twin 已实现的场景联动，抽取后可在不带篮球馆资产、体育规则、PostgreSQL 或 NATS 的最小工程中接入。

输入是控制 JSON、低频 RGBA 节目帧和宿主提供的场景对象；输出是场景属性变化、Program/Multiview RenderTarget、Pixel Streaming 视频及连接状态。控制服务不转码视频，也不自带生产 SFU。

## 实现方案

```text
Web 控制 / 外部系统 -> ASP.NET Core 控制模块 -> UE HTTP 轮询
    -> 相机 / LED 材质 / 显式绑定的灯光和贴图表面

UE 相机 -> GPU RenderTarget -> Pixel Streaming 2 编码
    -> 独立信令 / SFU（宿主提供） -> 浏览器官方播放器

UE Program RenderTarget -> GPU 绘制到 LED RenderTarget -> 场景屏幕材质
```

| 源码入口 | 责任 |
| --- | --- |
| `unreal/Plugins/SportsTwinRuntime/Source/SportsTwinRuntime/Private/SportsTwinCameraDirectorActor.cpp` / `ASportsTwinCameraDirectorActor` | 六路输入、独立 Program、2列3行 GPU Multiview、PTZ、Pixel Streaming 生命周期及 Program→LED |
| 同目录 `SportsTwinRuntimeSubsystem.cpp` / `USportsTwinRuntimeSubsystem` | HTTP 数据接收、LED epoch/revision、显示注册、场景设置与贴图委托 |
| 同目录 `SportsTwinScoreboardDisplay.cpp` / `ASportsTwinScoreboardDisplay` | RGBA 上传、屏体材质、滚动与映射、直播纹理覆盖和恢复 |
| 同目录 `SportsTwinSceneBindings.cpp` / `ASportsTwinSceneBindings` | 将宿主指定的灯光及表面绑定到设置/贴图更新 |
| `control/SceneBridge.Control/` | 可嵌入 ASP.NET Core 的控制模块，内存存储作为独立演示实现 |
| `web/` | 两路官方播放器 iframe、导播/PTZ/LED 控制示例，控制不走 WebRTC 输入通道 |

典型调用：Web `POST /api/v1/media/director/cut` 指定 `sourceId`，后台串行更新 Program/Preview 路由；UE 轮询后更新独立捕获相机。启用 `program-led` 后，UE 在 GPU 中把 Program 等比居中绘制到目标 LED 纹理（默认 1024×1024），不经过浏览器解码回灌。

**显示优先级：** 开启 Program 后，普通后台节目帧继续更新但不抢直播；成功提交 `manual=true` 的人工节目帧关闭 Program 覆盖；关闭 Program 后显示最近的后台节目。目标屏从 Program 捕获中隐藏，防止递归反馈。HTTP 成功表示控制服务接受请求，目前没有逐条 UE 应用确认。

## 平台与依赖

- UE 插件：C++、HLSL，使用本地 UE **5.8**、Windows/MSVC 工具链；依赖引擎 HTTP、ImageWrapper、CinematicCamera、RHI、RenderCore、PixelStreaming2、PixelStreaming2Core、PixelStreaming2Servers 等，完整声明见 Build.cs。
- 控制模块：C# / .NET **8** / ASP.NET Core shared framework，无额外 NuGet 包；验证环境为 Windows。其他平台需自行验证。
- 示例生成：UE PythonScriptPlugin、EditorScriptingUtilities，仅在独立示例工程生成引擎基础形状和简单材质，不需要 Blender 或球馆资源。
- 浏览器：现代 WebRTC 浏览器。播放器前端和信令服务器须匹配宿主 Pixel Streaming 安装；准备方式及本机实际版本见 [web/README.md](web/README.md)。源码包不分发引擎或官方生成的播放器 bundle。
- 宿主提供 UE 授权安装、编码器/显卡驱动、网络端口、HTTPS/WSS/TURN、SFU、鉴权、持久化和业务事件适配。独立 SFU 多客户端性能不属于本次验证。

## 公共接口

保留原实现的 `SportsTwinRuntime` 模块名和类型名以便溯源，不要与已有同名插件重复安装。

```cpp
Runtime->SetServerUrl(TEXT("http://127.0.0.1:10009"));
Runtime->RegisterLedDisplay(TEXT("scoreboard-ad"), 1024, 1024);
Runtime->UnregisterLedDisplay(TEXT("scoreboard-ad"));

// 纹理由 UE 对象生命周期持有，无需调用方读回 CPU 像素。
UTextureRenderTarget2D* Program = Director->GetProgramRenderTarget();
UTextureRenderTarget2D* Wall = Director->GetMultiviewRenderTarget();
Display->SetProgramTexture(Program);
Display->SetProgramTexture(nullptr); // 释放覆盖并恢复后台内容
```

`OnVisualSettingsUpdated`、`OnCourtTextureUpdated` 委托将场景设置/贴图交给宿主。保留的 game/score 字段是兼容呈现 DTO，不包含比赛规则或比分裁决。普通显示设置 `bDrawScoreboardFallback=false`；通用表面适配沿用历史 `courtTextureUrl` 字段名。

相机注册使用 UE 世界厘米/角度，PTZ 增量为度和焦距毫米；`MetersRightHandedToUnreal` 提供 `(x*100, -y*100, z*100)` 转换。UTC 为 Unix 毫秒，LED 帧为逐行 RGBA8、每像素4字节。直接场景操作在游戏线程完成，异步回调采用弱对象引用。

| 方法与路径 | 输入或行为 |
| --- | --- |
| `GET /api/v1/media/director` | Program、Preview、revision 和切换状态 |
| `POST /api/v1/media/director/preview`、`cut`、`auto` | `{"sourceId":"cam-ue-wide","durationMs":1000}` |
| `POST /api/v1/cameras/{id}/ptz` | `panDeltaDegrees`、`tiltDeltaDegrees`、`zoomDeltaMm`、`reset` |
| `GET/PUT /api/v1/media/director/program-led` | PUT `{"enabled":true}`；目标 DisplayId 来自配置 |
| `POST /api/v1/led/{id}/frame?manual=true` | 按该屏尺寸提交 RGBA8，人工接管 |
| `GET /api/v1/led/{id}/frame` | 原始帧及 epoch/revision，供 UE 使用，不作为连续视频流 |

完整契约、注册 DTO、错误响应和配置见 [control/README.md](control/README.md)。UE 初始化、材质参数和遗留限制见 [unreal/EXTRACTION.md](unreal/EXTRACTION.md)。

## 接入示例

以下命令从本模块目录执行，使用独立端口 **10009**，避免接入现有业务后台。

1. 按 [Web 准备说明](web/README.md) 从本机 UE 安装准备匹配播放器。
2. 启动最小控制服务并托管本模块 Web：

   ```powershell
   dotnet run --project control/SceneBridge.Sample -- --urls http://127.0.0.1:10009 --web-root "$PWD/web"
   ```

3. 编译独立 UE 示例，`UnrealRoot` 使用本机引擎目录：

   ```powershell
   ./scripts/build-unreal.ps1 -UnrealRoot '<UE_5.8>'
   ```

4. 打开 `unreal/SceneBridgeDemo/SceneBridgeDemo.uproject`，首次在 UE Python 入口运行 `unreal/Scripts/create_demo_scene.py`。它创建 `/Game/SceneBridgeDemo/SceneBridgeDemo`，已有同名地图时拒绝覆盖。打开该地图，开始 Play。
5. 访问 `http://127.0.0.1:10009/`，选择预监机位并 CUT，开启 Program LED；或提交静态测试节目：

   ```powershell
   python scripts/publish-test-frame.py
   ```

预期：服务返回帧版本，UE 屏幕显示彩条。打开 Program LED 后显示当前 Program；再次发布人工测试帧恢复彩条。示例地图、UE 编译文件和官方播放器均不属于发布源码。

接入已有宿主时引用 `control/SceneBridge.Control/SceneBridge.Control.csproj`，注册 `AddSceneBridge(...)` 并映射 `MapSceneBridge()`；可在返回的路由组上追加宿主鉴权。UE 复制插件，配置 `ServerUrl`、`TargetMesh`/`TargetMeshLabel`、`BaseLedMaterial`、`ProgramLedTargetDisplayId` 连接自己的场景。

## 验证

本次实际结果见 [VALIDATION.md](VALIDATION.md)，包括独立 UE 编译、控制 API 输入及浏览器脚本语法检查。完整 GPU 编码、远程 SFU、浏览器解码和屏幕画面需部署端人工验收。

已知边界：六路输入和 2×3 布局沿用当前实现；默认相机位置仅为演示，实际关卡用稳定 tag 绑定；AUTO 是延迟后的切换，没有淡入淡出；JPEG 备用图保留低频 CPU readback，实时链路使用 Pixel Streaming；不提供通用持久化 Cue 优先级引擎。PTZ 游标重启等兼容限制见 UE 文档。

来源见 [module.json](module.json)、[source-manifest.json](source-manifest.json) 和各子目录说明。许可见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。
