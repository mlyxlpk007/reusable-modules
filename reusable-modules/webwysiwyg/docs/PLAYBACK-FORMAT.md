# XStudio JSON 播放包 v1

XStudio 节目制作工作台仅导出结构化 JSON 播放包。该包面向后续 Android 或 Linux IPC 播放器实现；当前没有选定的播放器，也没有完成任何具体设备的实机适配。下面定义文件解析与资源像素的现有契约，不代表设备端已经实现播放。

## 文件与版本

ZIP 使用标准 UTF-8 文件名、CRC32 和中央目录；当前条目采用 store 方法，不再对 ZIP 条目压缩。位图记录自身使用 zlib 压缩。

| 文件 | 内容 |
| --- | --- |
| `playlist.json` | UTF-8、无缩进的结构化播放清单 |
| `Res.lib` | 按清单偏移寻址的顺序位图记录 |
| `<md5>.<扩展名>` | 引用的视频原始字节，仅在节目包含视频时存在 |
| `export-report.txt` | XStudio 导出报告与适配边界 |

JSON 包不包含 `playlist.xml`。JSON 清单中也没有内嵌 XML 字符串。导出器内部可用 DOM 组织节点，但输出使用字典与节点数组。

```json
{
  "format": "xstudio.playback",
  "version": 1,
  "resource": "Res.lib",
  "document": {
    "v": 1,
    "s": [],
    "d": [["LEDSYSTEM", ["LED_WEITH", "128", "LED_HEIGHT", "64", "ICREATE_PLAYER_VERSION", "1"]]]
  }
}
```

上述是仅演示屏幕节点的最小清单，不含可播放节目。消费者必须核对外层 `format` 和 `version`，以及内层 `document.v`，对未知版本明确拒绝，避免错读资源。

## 紧凑节点编码

`document` 采用项目与播放清单共享的无损节点编码。`s` 是字符串字典，`d` 是有序的文档子节点。所有字典索引均为从 0 开始的整数。名称和内容均可直接存字符串；只有按实际 UTF-8 字节成本计算能节省空间的重复字符串才进入字典，因此单次名称通常内联，字典也可以为空。

| 表示 | 含义 |
| --- | --- |
| `[tag, attributes, ...children]` | 元素；`tag` 为标签名字符串或非负字典索引 |
| `attributes = [name, value, ...]` | 按原顺序排列的属性名值对；`name` 为名称字符串或非负字典索引 |
| 字符串或非负整数 | 文本；整数表示 `s[index]` |
| `[-1, value]` | CDATA 节点 |
| `[-2, value]` | 注释节点 |
| `[-3, target, data]` | 处理指令；`target` 为目标名称字符串或非负字典索引 |

元素名、属性名、属性值、文本和上述节点的数据均可直接存字符串，或用整数索引引用字典。仅数组首项为负整数时识别为特殊节点；字符串标签不能通过数值大小比较来判断。**非负整数在此处是字符串引用，不是设备参数数值。** 例如属性值 `4` 应先读取 `s[4]`，再按属性语义转换为尺寸、颜色或偏移。字符串 `"4"` 才表示原始的字符 4。节点顺序、大小写、文本和未识别字段需要保留。工程实现见 `frontend/src/components/icreate/documentJson.js` 的 `encodeDocumentJson` / `decodeDocumentJson`；播放器可以直接消费解码后的树，无需创建或解析 XML。

## 播放树与位图

v1 保留已有扩展播放树的字段名称与语义，包括历史拼写。仅将其序列化从 XML 改成 JSON，不同时重命名字段，避免资源索引与效果参数发生二次转换。

| 节点或字段 | 含义 |
| --- | --- |
| `LEDSYSTEM/@LED_WEITH`, `@LED_HEIGHT` | 屏幕逻辑像素宽高 |
| `FRAMETASK` | 启用的节目；保留节目顺序、背景色与 `TIME_RULE2` 计划 |
| `Window_task` / `Window_info/WINDOW_RECT` | 内容类型与逻辑像素位置、宽高 |
| `Effect` | 入场、停留、出场、闪烁、透明色等参数 |
| `ImageInfo` | 单页位图资源引用 |
| `Amintion_Info` | 从一个资源偏移开始的连续动画记录 |
| `PLAYER_COMPOSED="1"` | 静态文字、艺术字或表格已合成，播放器不应再次绘制其中的文字背景 |
| `PLAYER_RASTER_ANIMATION/Page` | 动态填充、背景等已经逐页合成的帧序列 |
| `PLAYER_GLYPHS` | 日期、计时、天气、温湿度使用的覆盖率字形与整数排版参数 |
| `PLAYER_BORDER` | 独立边框覆盖率帧与颜色 |
| `Video_info` | 原视频文件的路径、MD5 引用等字段；解码能力仍需目标播放器验证 |

静态文字、艺术字、表格以浏览器逻辑像素分页绘制并导出位图，设备无需安装同名字体再排版。动态文本使用下述字形资源。视频与图片任务的裁切、滤镜参数沿用原字段；设备视频与动画、计划调度的执行仍需实现。

## `Res.lib` 记录

`Image_position` 是从 `Res.lib` 第 0 字节起算的无符号字节偏移。文件没有全局头、索引表或记录间填充。

所有位图引用的 `IMAGE_TYPE` 固定为 `1`，所有记录使用 zlib 压缩。记录结构为 `uint32_le bmpLength`、`uint32_le packedLength`，随后 `packedLength` 字节 zlib 数据；解压长度必须等于 `bmpLength`。`encodeResourceRecord(image)` 不再提供未压缩写入分支。

BMP 是 24 位、非压缩、从下到上排列的 BGR 像素，每行补齐到 4 字节。宽高读取 BMP 头并与 `IMAGE_WIDTH` / `IMAGE_HEIGHT` 核对。`Image_size` 延用历史的 `width × height × 4` 逻辑像素大小，它既不是 BMP 文件字节数，也不是压缩记录长度。独立 BMP 没有 alpha 通道：普通位图的 alpha 已按黑色底合成，字形与边框采用覆盖率语义。

动画记录从 `Amintion_Info/@Image_position` 开始，逐个读取 `Amintion_FrameCount` 个记录。每次前进 `8 + packedLength` 字节；不能用 `Image_size` 跨到下一帧。`Aniation_Rate` 是帧每秒，当前媒体与合成文字动画为 12，移动边框为 120。字段拼写保持不变。

## 动态字形与颜色

`PLAYER_GLYPHS/@LineHeight` 为正整数逻辑像素行高。每个 `Glyph` 包含 Unicode 码点 `Code`、整数前进量 `Advance` 以及一个 `ImageInfo` 引用。BMP 宽度等于 `Advance`，高度等于 `LineHeight`。BMP 三个通道相同，0 为透明覆盖率、255 为完全覆盖；不能把黑色背景当作不透明黑色矩形。

排版按 Unicode 码点遍历。遇到换行时 `x=0, y+=LineHeight`；其余字符在 `x>0 && x+Advance>区域宽度` 时先换行，然后绘制覆盖率并执行 `x+=Advance`。绘制裁剪到内容区域。日期/计时/天气/传感器各自字段决定当前文本和文字颜色；`WEEKDAYS/@D0` 到 `@D6` 为周日到周六文本。缺少字形时应明确报告，不应静默替换为设备字体。

历史文字颜色字段使用 Windows `COLORREF` 整数 `0x00BBGGRR`：`R=value&255`、`G=(value>>>8)&255`、`B=(value>>>16)&255`。以覆盖率 `a` 对每个颜色通道执行：

```text
destination = round((textColor * a + destination * (255 - a)) / 255)
```

浏览器与导出共用同一份整数度量和白色字形覆盖率。导出后的字形已经包含所用普通字体的栅格形状，设备不再依赖字体回退。浏览器加载字体完成后会使缓存失效；同一次导出的字形快照保持有效。

## 导出接口与验证

`exportPlaybackPackage(screen, assets, { signal, onProgress })` 是唯一的播放导出入口，返回 `{ blob, warnings }`。`inspectPlaybackExport(screen, assets)` 返回阻止完整导出的错误列表。格式固定为 XStudio JSON；传入已移除的 `profile` 选项会明确拒绝，不会忽略调用者的格式选择。系统不再提供 WinCE/Linux XML 播放包导出、未压缩位图写入或旧纹理回退分支。日期、计时、天气、温湿度保留动态字形；文字、艺术字、表格保留合成分页，动画保留逐页帧序列和独立边框。

自动验证涵盖：实际 ZIP 的 JSON 清单独立解码；独立解压 BMP 后按字形度量和颜色合成的像素与预览一致；文字、艺术字、表格合成页像素一致；纹理动画逐帧像素、连续记录偏移和独立边框保留；固定资源 SHA-256 不变；旧 `profile` 调用被明确拒绝。测试读取的原 PC BMP 夹具仅作为离线资源格式证据，不提供旧文件的产品导入或导出入口。字典编码减少重复标签与属性名；实际节省取决于内容，较小清单可能受版本外壳开销影响，不承诺每个项目都更小。

下表是迁移到 JSON 时记录的历史基准，XML 导出功能现已移除。统计为清单原始 UTF-8 字节，不含 `Res.lib`，也不代表整个 ZIP 同比例缩小。清理前后，同一离屏 Canvas 环境中的日期与温湿度 `Res.lib` SHA-256 分别保持 `c27b600d…65298d` 和 `18046a62…a9fda`；字体或栅格器变化时摘要可能变化，自动验证仍以独立重绘的像素一致为准。

| 样本 | `playlist.json` | 旧 `playlist.xml` | 清单减少 |
| --- | ---: | ---: | ---: |
| 日期时间、中文标签与动态字形 | 3649 B | 6188 B | 41.0% |
| 温湿度、中文标签与动态字形 | 3600 B | 6157 B | 41.5% |

目标 Android/Linux IPC 播放器未确定。仍需共同确定并实机验证：日期格式与时区、计时器基准与持久化、天气数据源和更新、传感器数据接入、缺字策略、计划与节目切换、入退场效果和闪烁时序、GIF 采样与循环、透明色与多层合成、视频解码以及设备帧率。旧点阵字库已按用户确认排除出本次一比一验收；OLE 对象尚未实现，作为独立剩余项记录。
