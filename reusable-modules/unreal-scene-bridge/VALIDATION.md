# 验证记录

验证日期：2026-12-08。对象为本目录抽取后的 `unreal-scene-bridge`，在独立宿主中检查；没有用原体育平台的运行结果代替模块验证。

源工程基线提交见 [module.json](module.json) 的 `sourceRevision`。此次抽取包含该提交之后的工作区修改，因此该提交号仅是追溯基线，不代表发布内容与该提交完全相同。发布文件字节数、SHA-256 和可定位的原文件指纹见 [source-manifest.json](source-manifest.json)。

## 已执行的检查

| 检查 | 环境与方法 | 实际结果 |
| --- | --- | --- |
| UE 插件闭合性及独立工程编译 | UE 5.8，Win64，Development Editor；复制到 C 盘独立临时工程编译，不依赖原球馆工程 | `Succeeded`，33.59 秒 |
| 示例关卡生成 | 在独立工程使用 NullRHI 执行 `unreal/Scripts/create_demo_scene.py` | 进程退出码 0，日志包含 `SCENE_BRIDGE_DEMO_CREATED`；生成新的示例地图及材质 |
| .NET 控制模块和示例编译 | .NET SDK 8.0.425，Release；控制库、示例宿主、检查程序 | 0 警告、0 错误 |
| 控制 HTTP 契约 | 临时 loopback Kestrel 上执行真实 HTTP 请求 | `PASS: 41 control checks`，退出码 0 |
| 静态 RGBA 节目发布与读取 | 执行 `scripts/publish-test-frame.py`，POST 后 GET 检查返回帧 | 1024×1024，4,194,304 字节，revision 1，HTTP 200 |
| 示例静态网页 | 由独立控制示例提供 Web 目录 | HTTP 200 |
| 浏览器脚本语法 | `node --check` 检查 `web/config.js`、`web/console.js`、`web/pixel-stream-player.js` | 通过 |
| PowerShell 脚本语法 | 使用 PowerShell 解析器检查构建及官方前端准备脚本 | 通过 |
| Python 和插件描述文件 | 示例 Python AST 检查及 `.uplugin` JSON 解析 | 通过 |

HTTP 检查覆盖导播切换及错误输入、动态相机注册、PTZ 排序与 epoch、帧字节及版本、消费者心跳、人工节目夺回 Program LED 等行为。它们验证控制模块契约，不构成视频帧率或 UE 已应用每条命令的证明。检查程序可通过 `dotnet run --project control/SceneBridge.Checks -c Release` 再次执行。

UE 构建报告 MSVC **14.51.36260 并非该引擎的 preferred 工具链**，但本次编译成功；不因此宣称所有 MSVC 版本均兼容。第一次在 E 盘构建因磁盘空间不足失败，清理本轮生成的缓存并迁移到 C 盘独立临时工程后成功。该问题属于构建环境，并非隐藏的成功结果。本次未安装新依赖或更改系统工具链。

## 已检查但不能据此推断的行为

- NullRHI 关卡生成验证了 Python API、资产创建和保存过程；它没有执行 GPU 渲染、硬件编码或浏览器解码。
- HTTP 200 说明服务接受请求或返回内容。目前协议没有逐条 UE 渲染应用确认，不能把 HTTP 成功等同于 LED 已显示目标画面。
- UE 编译证明声明的源码依赖在此编辑器配置下闭合；未验证 Shipping/Cooked、Linux 或其他 UE 版本。
- 示例网页已提供并检查脚本语法；没有完成新模块全部交互的真人浏览器验收。

## 尚待部署端人工验收

1. 准备与 UE 安装匹配的官方播放器，启动独立控制服务和生成的示例关卡；确认 Program 与 Multiview 都是持续动态图像。
2. 操作预监、CUT、PTZ，确认 UE 场景响应且媒体连接保持；AUTO 的当前实现是延迟切换，没有交叉淡化。
3. 开启 Program LED，确认场景面板显示 GPU Program 输出；发布人工静态帧后确认恢复静态节目，普通后台帧不抢占直播。
4. 调整显式绑定灯光亮度及表面纹理，确认仅目标对象变化。
5. 按实际部署验证硬件编码、显卡驱动、长时间运行、多个观看者、独立 SFU、WAN/ICE/TURN、HTTPS/WSS 及目标画质和帧率。

完整 GPU 视频链路、独立媒体服务器、广域网以及真人查看 UE 屏幕画面的结果，本次均未人工验证。资源和参数配置限制见 [unreal/EXTRACTION.md](unreal/EXTRACTION.md)；浏览器准备和媒体依赖见 [web/README.md](web/README.md)。

生成的地图、材质、官方播放器 bundle、构建产物和缓存不发布。源码清单排除 `Binaries`、`Intermediate`、`Saved`、`DerivedDataCache`、`bin`、`obj`、`.runtime`、`.vs`、`__pycache__`、`web/vendor` 以及 Unreal 二进制资产；清单自身不递归计算哈希。
