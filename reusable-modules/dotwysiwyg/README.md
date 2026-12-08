# dotWYSIWYG

从 iCreate C# 工程中抽取的独立富文本编辑器：外层使用 Avalonia，文字区域使用 Windows RichEdit，输入和输出采用 RTF。保留中英文混排、选区字体与颜色、粗体／斜体／下划线、段落左中右对齐，以及打开、保存、剪切、复制、粘贴、撤销和重做。

模块不依赖 iCreate 的节目对象、XML、设备通信、播放器、素材或渲染器。它是 **Windows RTF 编辑控件**，不提供 HTML 编辑、Linux/macOS 桌面支持或 LED 节目渲染。

## 实现方案

- [`src/DotWYSIWYG.Avalonia/RichTextEditor.cs`](src/DotWYSIWYG.Avalonia/RichTextEditor.cs)：可嵌入的 Avalonia `UserControl`，包括完整工具栏、文档状态和宿主扩展回调。
- [`src/DotWYSIWYG.Avalonia/NativeRichTextHost.cs`](src/DotWYSIWYG.Avalonia/NativeRichTextHost.cs)：使用 `NativeControlHost` 嵌入 RichEdit 子窗口，处理重挂、重绘、格式变化和最终释放。
- [`src/DotWYSIWYG.Avalonia/RichTextDocument.cs`](src/DotWYSIWYG.Avalonia/RichTextDocument.cs)：不可变文档快照。
- [`src/DotWYSIWYG.Avalonia/RichTextEditorDialog.cs`](src/DotWYSIWYG.Avalonia/RichTextEditorDialog.cs)：独立模态编辑，确认返回新文档，取消返回 `null`。
- [`samples/DotWYSIWYG.Demo`](samples/DotWYSIWYG.Demo)：不引用原工程的最小可运行应用。
- [`tests/DotWYSIWYG.Verification`](tests/DotWYSIWYG.Verification)：真实 Avalonia 窗口与原生 RichEdit 验证。

典型调用：宿主创建编辑控件并载入 `RichTextDocument` → RichEdit 保存选区格式与段落 → 工具栏和输入提交格式变化 → `DocumentChanged` 返回文档快照 → 宿主自行持久化。控件不接管宿主的项目历史、保存路径或设备输出。

## 平台与依赖

| 项目 | 要求 |
| --- | --- |
| 语言与目标框架 | C# / `net10.0-windows` |
| 构建工具 | .NET 10 SDK |
| 控件直接依赖 | `Avalonia` 12.1.4、Windows Forms / Windows RichEdit |
| 示例应用 | `Avalonia.Desktop`、`Avalonia.Themes.Fluent` 12.1.4 |
| 运行 | Windows、.NET 10 Windows Desktop Runtime、STA UI 线程 |
| 主题与应用生命周期 | 由宿主提供 Avalonia `Application`、平台后端和控件主题；示例使用 Fluent Dark |

系统字体选择器使用 Windows `FontDialog`；颜色选择为独立 Avalonia 对话框。RTF 默认字体沿用原实现的 Tahoma 8.25pt，编辑区域初始黑底绿字，载入的 RTF 字体和字符颜色优先。

## 公共接口

命名空间为 `DotWYSIWYG`：

```csharp
public sealed record RichTextDocument(string Rtf, bool BinaryTextColor = false);

// RichTextEditor : Avalonia.Controls.UserControl, IDisposable
var editor = new RichTextEditor();
editor.LoadDocument(new RichTextDocument("Hello / 你好"));
RichTextDocument snapshot = editor.GetDocument();
editor.DocumentChanged += document => { /* 宿主保存新快照 */ };
editor.Error += exception => { /* 交互操作失败提示 */ };

editor.SetAlignment(System.Windows.Forms.HorizontalAlignment.Center);
editor.SetTextColor(System.Drawing.Color.Lime);
editor.ToggleFontStyle(System.Drawing.FontStyle.Bold);
editor.CommitFormatting();
editor.Undo();
editor.Redo();
editor.LoadFile("document.rtf");
editor.SaveFile("document.rtf");

RichTextDocument? result = await RichTextEditorDialog.ShowAsync(owner, snapshot);
if (result is not null) editor.LoadDocument(result);
```

模态入口还支持可选的 `Action<RichTextEditor>? configure` 第三个参数，可在显示前为该编辑器配置 `EffectsEditor`／`LayoutEditor`。两个参数的基础调用不启用宿主扩展。

构造、调用和释放均须位于 STA Avalonia UI 线程。`LoadDocument` 是静默载入基线，清空本地撤销历史，不发出 `DocumentChanged`；载入后 RTF 会由 RichEdit 规范化，不能按原始字符串字节比较格式保真。读取快照、相同值提交和初始绑定不会制造修改通知。

`Rtf` 和 `BinaryTextColor` 提供 Avalonia 属性；`NativeEditor` 暴露实际的 `System.Windows.Forms.RichTextBox`。通过该原生接口直接改变选区格式时，需调用 `CommitFormatting()` 触发文档更新。内置工具栏已处理格式提交。

`LoadFile` 按 `.rtf`／`.txt` 扩展名区分解析：RTF 交由 RichEdit 按文档代码页读取，TXT 按 UTF-8 读取且始终视为字面文字。程序化载入保持现有 `BinaryTextColor`，不发修改通知；用户通过“Open”按钮导入成功后会发出修改通知。其他扩展名抛出 `NotSupportedException`。

控件交互错误会在编辑器内显示，并通过 `Error` 回调通知；直接调用同步文件 API 时，I/O 或无效输入异常交由调用方处理。宿主应在拥有它的窗口关闭或控件最终弃用时调用 `Dispose()`；切换页签的临时脱离不会销毁文档。

### 渲染选项与宿主扩展

`BinaryTextColor` 对应原工程“去抗锯齿”开关，按钮位于颜色按钮前。它只是文档元数据：宿主渲染时可按 RGB 分量 `< 100 → 0`、`>= 100 → 255` 处理。**本模块不包含该光栅处理算法，不会改写 RTF 颜色或编辑区域像素**。单独保存 `.rtf` 或 `.txt` 也不会持久化该标记；宿主需连同文档快照保存。

```csharp
editor.EffectsEditor = async document =>
{
    // 用宿主自己的特效对话框编辑快照；取消时返回 null。
    return await EditHostEffectsAsync(document);
};
editor.LayoutEditor = async document => await EditHostLayoutAsync(document);
```

这两个属性的类型均为 `Func<RichTextDocument, Task<RichTextDocument?>>?`。未提供回调时按钮隐藏，返回 `null` 时原文档不变；接受时仅应用返回的新快照。回调不会获得可变的节目对象。模板中的 `EditHostEffectsAsync`／`EditHostLayoutAsync` 为宿主提供的示例方法名，不属于本库 API。

## 接入示例

将整个模块目录放入工程的依赖目录，并引用控件工程：

```xml
<PropertyGroup>
  <TargetFramework>net10.0-windows</TargetFramework>
  <UseWindowsForms>true</UseWindowsForms>
</PropertyGroup>
<ItemGroup>
  <ProjectReference Include="../dotwysiwyg/src/DotWYSIWYG.Avalonia/DotWYSIWYG.Avalonia.csproj" />
</ItemGroup>
```

宿主已有 Avalonia 应用时，把 `RichTextEditor` 加入窗口或面板即可。需在 `[STAThread]` 入口启动 Avalonia 生命周期，并安装 Fluent 等控件主题；完整可编译示例见 `samples/DotWYSIWYG.Demo/Program.cs`。首次依赖还原需要 NuGet 网络访问，固定版本和包源见工程及 `NuGet.Config`。

构建、示例与验证命令见下方；包可以本地打包，不表示已发布到 nuget.org：

```powershell
dotnet pack src/DotWYSIWYG.Avalonia -c Release -o artifacts/packages
```

本次已实际生成 `dotWYSIWYG.Avalonia.1.0.0.nupkg`，并在模块目录之外的新项目中通过 `PackageReference` 还原、编译成功（0 警告、0 错误）。包中包含控件 DLL、README、LICENSE 和 NOTICE；没有打入原 iCreate 程序集。该包仅在本地验证，未上传至 nuget.org。

## 验证

验证日期：2026-12-08。三个独立工程的 Release 构建为 **0 警告、0 错误，18 项原生 UI 场景全部通过**，不引用原 iCreate 解决方案。

```powershell
# 在本模块根目录执行：还原、构建、打开真实测试窗口并检查报告
.\scripts\verify.ps1

# 启动独立示例
dotnet run --project samples/DotWYSIWYG.Demo -c Release
```

脚本的 `-PackagesPath` 参数可指定已有 NuGet 缓存，`-NoRestore` 可在已还原依赖后跳过还原。本次首次运行使用已缓存的 Avalonia 12.1.4 包完成还原，最终使用同一缓存与 `-NoRestore` 复验。

覆盖：中英文／混合字体颜色／段落对齐保真、格式变化通知与同值抑制、静默加载与清除原生撤销、二值颜色元数据、RTF/TXT 往返与无效文件保留原文档、撤销重做、宿主回调接受／取消／错误、异步等待期间只读恢复、模态 OK／Cancel／原生 Escape、切换页签保留 HWND／选区／撤销，以及显式资源释放。

生成报告和真实控件截图位于 `artifacts/verification/results.json` 与 `editor.png`。截图使用实际 Avalonia 视觉树与独立打印的 RichEdit HWND 表面合成，不是网页效果图。剪贴板、交互式系统字体选择器和系统文件选择器未自动操作；剪贴板命令沿用原生 RichEdit 行为，验证未改变用户剪贴板。

生成的 `bin/`、`obj/`、缓存、截图、RTF 测试文件和本地包均不提交到模块库。这里的独立验证不等同于原 iCreate 整个节目软件或播放器的验收。

已验证环境以 Windows 10 x64、.NET SDK 10.0.105 和 Avalonia 12.1.4 为准；未声称跨平台、混合 DPI 或原播放器渲染的验收。

源码遵循仓库 Apache-2.0 许可证；来源与第三方运行时边界见 [NOTICE](NOTICE) 和 [LICENSE](LICENSE)。
