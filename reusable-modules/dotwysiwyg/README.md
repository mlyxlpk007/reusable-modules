# dotWYSIWYG

�� iCreate C# �����г�ȡ�Ķ������ı��༭�������ʹ�� Avalonia����������ʹ�� Windows RichEdit�������������� RTF��������Ӣ�Ļ��š�ѡ����������ɫ�����壯б�壯�»��ߡ����������Ҷ��룬�Լ��򿪡����桢���С����ơ�ճ����������������

ģ�鲻���� iCreate �Ľ�Ŀ����XML���豸ͨ�š����������زĻ���Ⱦ�������� **Windows RTF �༭�ؼ�**�����ṩ HTML �༭��Linux/macOS ����֧�ֻ� LED ��Ŀ��Ⱦ��

## ʵ�ַ���

- [`src/DotWYSIWYG.Avalonia/RichTextEditor.cs`](src/DotWYSIWYG.Avalonia/RichTextEditor.cs)����Ƕ��� Avalonia `UserControl`�������������������ĵ�״̬��������չ�ص���
- [`src/DotWYSIWYG.Avalonia/NativeRichTextHost.cs`](src/DotWYSIWYG.Avalonia/NativeRichTextHost.cs)��ʹ�� `NativeControlHost` Ƕ�� RichEdit �Ӵ��ڣ������عҡ��ػ桢��ʽ�仯�������ͷš�
- [`src/DotWYSIWYG.Avalonia/RichTextDocument.cs`](src/DotWYSIWYG.Avalonia/RichTextDocument.cs)�����ɱ��ĵ����ա�
- [`src/DotWYSIWYG.Avalonia/RichTextEditorDialog.cs`](src/DotWYSIWYG.Avalonia/RichTextEditorDialog.cs)������ģ̬�༭��ȷ�Ϸ������ĵ���ȡ������ `null`��
- [`samples/DotWYSIWYG.Demo`](samples/DotWYSIWYG.Demo)��������ԭ���̵���С������Ӧ�á�
- [`tests/DotWYSIWYG.Verification`](tests/DotWYSIWYG.Verification)����ʵ Avalonia ������ԭ�� RichEdit ��֤��

���͵��ã����������༭�ؼ������� `RichTextDocument` �� RichEdit ����ѡ����ʽ����� �� �������������ύ��ʽ�仯 �� `DocumentChanged` �����ĵ����� �� �������г־û����ؼ����ӹ���������Ŀ��ʷ������·�����豸�����

## ƽ̨������

| ��Ŀ | Ҫ�� |
| --- | --- |
| ������Ŀ���� | C# / `net10.0-windows` |
| �������� | .NET 10 SDK |
| �ؼ�ֱ������ | `Avalonia` 12.1.4��Windows Forms / Windows RichEdit |
| ʾ��Ӧ�� | `Avalonia.Desktop`��`Avalonia.Themes.Fluent` 12.1.4 |
| ���� | Windows��.NET 10 Windows Desktop Runtime��STA UI �߳� |
| ������Ӧ���������� | �������ṩ Avalonia `Application`��ƽ̨��˺Ϳؼ����⣻ʾ��ʹ�� Fluent Dark |

ϵͳ����ѡ����ʹ�� Windows `FontDialog`����ɫѡ��Ϊ���� Avalonia �Ի���RTF Ĭ����������ԭʵ�ֵ� Tahoma 8.25pt���༭�����ʼ�ڵ����֣������ RTF ������ַ���ɫ���ȡ�

## �����ӿ�

�����ռ�Ϊ `DotWYSIWYG`��

```csharp
public sealed record RichTextDocument(string Rtf, bool BinaryTextColor = false);

// RichTextEditor : Avalonia.Controls.UserControl, IDisposable
var editor = new RichTextEditor();
editor.LoadDocument(new RichTextDocument("Hello / ���"));
RichTextDocument snapshot = editor.GetDocument();
editor.DocumentChanged += document => { /* ���������¿��� */ };
editor.Error += exception => { /* ��������ʧ����ʾ */ };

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

ģ̬��ڻ�֧�ֿ�ѡ�� `Action<RichTextEditor>? configure` ������������������ʾǰΪ�ñ༭������ `EffectsEditor`��`LayoutEditor`�����������Ļ������ò�����������չ��

���졢���ú��ͷž���λ�� STA Avalonia UI �̡߳�`LoadDocument` �Ǿ�Ĭ������ߣ���ձ��س�����ʷ�������� `DocumentChanged`������� RTF ���� RichEdit �淶�������ܰ�ԭʼ�ַ����ֽڱȽϸ�ʽ���档��ȡ���ա���ֵͬ�ύ�ͳ�ʼ�󶨲��������޸�֪ͨ��

`Rtf` �� `BinaryTextColor` �ṩ Avalonia ���ԣ�`NativeEditor` ��¶ʵ�ʵ� `System.Windows.Forms.RichTextBox`��ͨ����ԭ���ӿ�ֱ�Ӹı�ѡ����ʽʱ������� `CommitFormatting()` �����ĵ����¡����ù������Ѵ�����ʽ�ύ��

`LoadFile` �� `.rtf`��`.txt` ��չ�����ֽ�����RTF ���� RichEdit ���ĵ�����ҳ��ȡ��TXT �� UTF-8 ��ȡ��ʼ����Ϊ�������֡��������뱣������ `BinaryTextColor`�������޸�֪ͨ���û�ͨ����Open����ť����ɹ���ᷢ���޸�֪ͨ��������չ���׳� `NotSupportedException`��

�ؼ�����������ڱ༭������ʾ����ͨ�� `Error` �ص�֪ͨ��ֱ�ӵ���ͬ���ļ� API ʱ��I/O ����Ч�����쳣���ɵ��÷�����������Ӧ��ӵ�����Ĵ��ڹرջ�ؼ���������ʱ���� `Dispose()`���л�ҳǩ����ʱ���벻�������ĵ���

### ��Ⱦѡ����������չ

`BinaryTextColor` ��Ӧԭ���̡�ȥ����ݡ����أ���ťλ����ɫ��ťǰ����ֻ���ĵ�Ԫ���ݣ�������Ⱦʱ�ɰ� RGB ���� `< 100 �� 0`��`>= 100 �� 255` ������**��ģ�鲻�����ù�դ�����㷨�������д RTF ��ɫ��༭��������**���������� `.rtf` �� `.txt` Ҳ����־û��ñ�ǣ���������ͬ�ĵ����ձ��档

```csharp
editor.EffectsEditor = async document =>
{
    // �������Լ�����Ч�Ի���༭���գ�ȡ��ʱ���� null��
    return await EditHostEffectsAsync(document);
};
editor.LayoutEditor = async document => await EditHostLayoutAsync(document);
```

���������Ե����;�Ϊ `Func<RichTextDocument, Task<RichTextDocument?>>?`��δ�ṩ�ص�ʱ��ť���أ����� `null` ʱԭ�ĵ����䣻����ʱ��Ӧ�÷��ص��¿��ա��ص������ÿɱ�Ľ�Ŀ����ģ���е� `EditHostEffectsAsync`��`EditHostLayoutAsync` Ϊ�����ṩ��ʾ���������������ڱ��� API��

## ����ʾ��

������ģ��Ŀ¼���빤�̵�����Ŀ¼�������ÿؼ����̣�

```xml
<PropertyGroup>
  <TargetFramework>net10.0-windows</TargetFramework>
  <UseWindowsForms>true</UseWindowsForms>
</PropertyGroup>
<ItemGroup>
  <ProjectReference Include="../dotwysiwyg/src/DotWYSIWYG.Avalonia/DotWYSIWYG.Avalonia.csproj" />
</ItemGroup>
```

�������� Avalonia Ӧ��ʱ���� `RichTextEditor` ���봰�ڻ���弴�ɡ����� `[STAThread]` ������� Avalonia �������ڣ�����װ Fluent �ȿؼ����⣻�����ɱ���ʾ���� `samples/DotWYSIWYG.Demo/Program.cs`���״�������ԭ��Ҫ NuGet ������ʣ��̶��汾�Ͱ�Դ�����̼� `NuGet.Config`��

������ʾ������֤������·��������Ա��ش��������ʾ�ѷ����� nuget.org��

```powershell
dotnet pack src/DotWYSIWYG.Avalonia -c Release -o artifacts/packages
```

������ʵ������ `dotWYSIWYG.Avalonia.1.0.0.nupkg`������ģ��Ŀ¼֮�������Ŀ��ͨ�� `PackageReference` ��ԭ������ɹ���0 ���桢0 ���󣩡����а����ؼ� DLL��README��LICENSE �� NOTICE��û�д���ԭ iCreate ���򼯡��ð����ڱ�����֤��δ�ϴ��� nuget.org��

## ��֤

��֤���ڣ�2026-12-08�������������̵� Release ����Ϊ **0 ���桢0 ����18 ��ԭ�� UI ����ȫ��ͨ��**��������ԭ iCreate ���������

```powershell
# �ڱ�ģ���Ŀ¼ִ�У���ԭ������������ʵ���Դ��ڲ���鱨��
.\scripts\verify.ps1

# ��������ʾ��
dotnet run --project samples/DotWYSIWYG.Demo -c Release
```

�ű��� `-PackagesPath` ������ָ������ NuGet ���棬`-NoRestore` �����ѻ�ԭ������������ԭ�������״�����ʹ���ѻ���� Avalonia 12.1.4 ����ɻ�ԭ������ʹ��ͬһ������ `-NoRestore` ���顣

���ǣ���Ӣ�ģ����������ɫ��������뱣�桢��ʽ�仯֪ͨ��ֵͬ���ơ���Ĭ���������ԭ����������ֵ��ɫԪ���ݡ�RTF/TXT ��������Ч�ļ�����ԭ�ĵ������������������ص����ܣ�ȡ���������첽�ȴ��ڼ�ֻ���ָ���ģ̬ OK��Cancel��ԭ�� Escape���л�ҳǩ���� HWND��ѡ�����������Լ���ʽ��Դ�ͷš�

���ɱ������ʵ�ؼ���ͼλ�� `artifacts/verification/results.json` �� `editor.png`����ͼʹ��ʵ�� Avalonia �Ӿ����������ӡ�� RichEdit HWND ����ϳɣ�������ҳЧ��ͼ�������塢����ʽϵͳ����ѡ������ϵͳ�ļ�ѡ����δ�Զ���������������������ԭ�� RichEdit ��Ϊ����֤δ�ı��û������塣

���ɵ� `bin/`��`obj/`�����桢��ͼ��RTF �����ļ��ͱ��ذ������ύ��ģ��⡣����Ķ�����֤����ͬ��ԭ iCreate ������Ŀ�����򲥷��������ա�

����֤������ Windows 10 x64��.NET SDK 10.0.105 �� Avalonia 12.1.4 Ϊ׼��δ���ƿ�ƽ̨����� DPI ��ԭ��������Ⱦ�����ա�

Դ����ѭ�ֿ� Apache-2.0 ����֤����Դ�����������ʱ�߽�� [NOTICE](NOTICE) �� [LICENSE](LICENSE)��
