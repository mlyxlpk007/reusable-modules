using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Interactivity;
using Avalonia.Media.Imaging;
using Avalonia.Styling;
using Avalonia.Themes.Fluent;
using Avalonia.VisualTree;
using DotWYSIWYG;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace DotWYSIWYG.Verification;

internal static class Program
{
    internal static string OutputDirectory { get; private set; } = "";
    internal static int Result { get; set; }

    [STAThread]
    private static int Main(string[] args)
    {
        OutputDirectory = Path.GetFullPath(args.FirstOrDefault() ?? Path.Combine(AppContext.BaseDirectory, "artifacts"));
        Directory.CreateDirectory(OutputDirectory);
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        Forms.Application.SetHighDpiMode(Forms.HighDpiMode.PerMonitorV2);
        try
        {
            int result = AppBuilder.Configure<VerificationApp>().UsePlatformDetect()
                .With(new Win32PlatformOptions { RenderingMode = [Win32RenderingMode.Software], CompositionMode = [Win32CompositionMode.RedirectionSurface] })
                .StartWithClassicDesktopLifetime(args);
            return Result != 0 ? Result : result;
        }
        catch (Exception error)
        {
            File.WriteAllText(Path.Combine(OutputDirectory, "fatal-error.txt"), error.ToString());
            return 1;
        }
    }
}

public sealed class VerificationApp : Application
{
    public override void Initialize() { RequestedThemeVariant = ThemeVariant.Dark; Styles.Add(new FluentTheme()); }
    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            var editor = new RichTextEditor();
            var window = new Window { Title = "dotWYSIWYG �� native verification", Width = 1120, Height = 760, ShowInTaskbar = false, Content = editor };
            window.Opened += async (_, _) =>
            {
                try { await Task.Delay(500); await Verification.RunAsync(window, editor, Program.OutputDirectory); }
                catch (Exception error) { Program.Result = 1; File.WriteAllText(Path.Combine(Program.OutputDirectory, "verification-error.txt"), error.ToString()); }
                finally { window.Close(); }
            };
            window.Closed += (_, _) => editor.Dispose();
            desktop.MainWindow = window;
        }
        base.OnFrameworkInitializationCompleted();
    }
}

internal static class Verification
{
    private sealed record Scenario(string Name, bool Passed, string? Error);
    private static Task Pulse() => Task.Delay(130);
    private static void Require(bool value, string message) { if (!value) throw new InvalidOperationException(message); }
    private static Button FindButton(Control root, string name) => root.GetVisualDescendants().OfType<Button>().Single(button => button.Name == name);
    private static void Click(Button button)
    {
        Require(button.IsEffectivelyEnabled, "Native command is disabled: " + button.Name);
        button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
    }
    private static Window DialogWindow(Window owner) => ((IClassicDesktopStyleApplicationLifetime)Application.Current!.ApplicationLifetime!).Windows.Single(window => window != owner && window.Name == "EditorDialog");

    public static async Task RunAsync(Window window, RichTextEditor editor, string output)
    {
        var cases = new List<Scenario>();
        async Task Run(string name, Func<Task> test)
        {
            try { await test(); cases.Add(new Scenario(name, true, null)); }
            catch (Exception error) { cases.Add(new Scenario(name, false, error.ToString())); }
        }
        var rich = editor.NativeEditor;
        await Run("Standalone native Avalonia editor on STA without iCreate assemblies", async () =>
        {
            await Pulse(); Require(Thread.CurrentThread.GetApartmentState() == ApartmentState.STA, "RichEdit requires an STA UI thread.");
            Require(rich.IsHandleCreated && editor.NativeHost.IsEffectivelyVisible, "A real child RichEdit HWND was not attached to the displayed Avalonia editor.");
            Require(!AppDomain.CurrentDomain.GetAssemblies().Any(a => a.GetName().Name?.StartsWith("ICreate", StringComparison.OrdinalIgnoreCase) == true), "Standalone build loaded an iCreate business dependency.");
            Require(FindButton(editor, "AlignCenter") is not null && FindButton(editor, "Color") is not null, "Formatting toolbar was not attached.");
        });
        await Run("Loading and repeated loading do not emit edits or retain native undo", async () =>
        {
            int events = 0; void Changed(RichTextDocument _) => events++;
            editor.DocumentChanged += Changed;
            try
            {
                editor.LoadDocument(new RichTextDocument("�����ı� �� Load text")); await Pulse();
                var current = editor.GetDocument(); editor.LoadDocument(current); await Pulse(); editor.CommitFormatting();
                Require(events == 0, $"Loading emitted {events} user-edit notifications.");
                Require(!rich.CanUndo, "Loading preserved an unrelated undo history.");
                Require(rich.Text == "�����ı� �� Load text" && current.Rtf.StartsWith(@"{\rtf", StringComparison.Ordinal), "Plain-text input was not normalized to readable RTF.");
            }
            finally { editor.DocumentChanged -= Changed; }
        });
        await Run("Mixed Chinese/Latin text, fonts, colors and paragraph alignment round-trip", async () =>
        {
            var document = MixedDocument(); editor.LoadDocument(document); await Pulse();
            Require(rich.Text == "Alpha ����\nMixed RTF", "Unicode text did not round-trip.");
            rich.Select(0, 5); Require(rich.SelectionColor.ToArgb() == Drawing.Color.Red.ToArgb(), "Latin selected range lost red color.");
            Require(rich.SelectionFont?.Bold == true, "Latin selected range lost bold font.");
            rich.Select(6, 2); Require(rich.SelectionColor.ToArgb() == Drawing.Color.Blue.ToArgb() && rich.SelectionFont?.Italic == true, "Chinese selected range lost its distinct font/color.");
            rich.Select(0, 0); Require(rich.SelectionAlignment == Forms.HorizontalAlignment.Center, "First paragraph center alignment was lost.");
            rich.Select(rich.TextLength - 1, 0); Require(rich.SelectionAlignment == Forms.HorizontalAlignment.Right, "Second paragraph right alignment was lost.");
            var detached = editor.GetDocument(); editor.LoadDocument(detached); await Pulse(); Require(rich.Text.Contains("����", StringComparison.Ordinal), "A second RTF load corrupted Unicode.");
        });
        await Run("Color, font and paragraph-only changes notify, identical commits do not", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Format")); await Pulse(); rich.SelectAll();
            int events = 0; void Changed(RichTextDocument _) => events++; editor.DocumentChanged += Changed;
            try
            {
                editor.SetTextColor(Drawing.Color.OrangeRed); Require(events > 0, "Color-only format edit did not notify."); int colorCount = events;
                editor.CommitFormatting(); editor.SetTextColor(Drawing.Color.OrangeRed); Require(events == colorCount, "Identical format emitted a duplicate change.");
                editor.ToggleFontStyle(Drawing.FontStyle.Bold); Require(rich.SelectionFont?.Bold == true && events > colorCount, "Bold edit did not notify or apply."); int fontCount = events;
                editor.SetAlignment(Forms.HorizontalAlignment.Center); Require(rich.SelectionAlignment == Forms.HorizontalAlignment.Center && events > fontCount, "Paragraph-only edit did not notify or apply.");
                Require(rich.Text == "Format", "Formatting changed plain text.");
            }
            finally { editor.DocumentChanged -= Changed; }
        });
        await Run("Left/center/right commands change only selected paragraph", async () =>
        {
            editor.LoadDocument(new RichTextDocument("first\nsecond")); await Pulse();
            foreach (var pair in new[] { ("AlignLeft", Forms.HorizontalAlignment.Left), ("AlignCenter", Forms.HorizontalAlignment.Center), ("AlignRight", Forms.HorizontalAlignment.Right) })
            {
                rich.Select(0, 0); Click(FindButton(editor, pair.Item1));
                Require(rich.SelectionAlignment == pair.Item2, "Native toolbar alignment mismatch: " + pair.Item1);
                rich.Select(rich.TextLength - 1, 0); Require(rich.SelectionAlignment == Forms.HorizontalAlignment.Left, "Formatting changed an unselected paragraph.");
            }
        });
        await Run("Binary RGB option is metadata and leaves original RTF colors unchanged", async () =>
        {
            editor.LoadDocument(MixedDocument()); await Pulse(); string original = editor.GetDocument().Rtf;
            int events = 0; void Changed(RichTextDocument _) => events++; editor.DocumentChanged += Changed;
            try
            {
                editor.BinaryTextColor = true; Require(editor.GetDocument().BinaryTextColor && editor.GetDocument().Rtf == original, "Binary option quantized the editable RTF.");
                int first = events; Require(first == 1, "Binary metadata change did not produce exactly one document event.");
                editor.BinaryTextColor = true; Require(events == first, "Same binary metadata emitted another change.");
                editor.LoadDocument(editor.GetDocument()); await Pulse(); Require(editor.BinaryTextColor && editor.GetDocument().Rtf == original, "Loading lost binary metadata or original colors.");
            }
            finally { editor.DocumentChanged -= Changed; }
        });
        await Run("RTF and UTF-8 plain-text file import/export use standalone entry points", async () =>
        {
            editor.LoadDocument(MixedDocument()); await Pulse();
            string rtfFile = Path.Combine(output, "roundtrip.rtf"), textFile = Path.Combine(output, "roundtrip.txt");
            editor.SaveFile(rtfFile); editor.SaveFile(textFile); Require(File.ReadAllText(rtfFile).StartsWith(@"{\rtf", StringComparison.Ordinal), "RTF file was not RTF.");
            editor.LoadDocument(new RichTextDocument("replacement")); editor.LoadFile(rtfFile); await Pulse();
            rich.Select(6, 2); Require(rich.Text.Contains("����", StringComparison.Ordinal) && rich.SelectionColor.ToArgb() == Drawing.Color.Blue.ToArgb(), "RTF file lost Unicode or mixed colors.");
            editor.LoadFile(textFile); await Pulse(); Require(rich.Text == "Alpha ����\nMixed RTF", "Plain UTF-8 file round trip changed text.");
        });
        await Run("Invalid RTF file cannot replace the current document; TXT remains literal", async () =>
        {
            editor.LoadDocument(MixedDocument()); await Pulse(); var before = editor.GetDocument();
            string invalid = Path.Combine(output, "invalid.rtf"); File.WriteAllText(invalid, "This file is not RTF.");
            bool rejected = false;
            try { editor.LoadFile(invalid); }
            catch (ArgumentException) { rejected = true; }
            Require(rejected && editor.GetDocument() == before, "An invalid RTF file silently replaced the current document.");
            string literal = Path.Combine(output, "literal-signature.txt"); const string text = @"{\rtf1 literal text should not be interpreted}"; File.WriteAllText(literal, text);
            editor.LoadFile(literal); await Pulse(); Require(rich.Text == text, "A TXT file was incorrectly interpreted as RTF by its contents.");
        });
        await Run("Native undo and redo toolbar restore an actual inserted edit", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Before")); await Pulse(); rich.Select(rich.TextLength, 0); rich.SelectedText = " after"; editor.CommitFormatting(); await Pulse();
            Require(rich.CanUndo, "Inserting text did not create native undo history."); Click(FindButton(editor, "Undo")); await Pulse(); Require(rich.Text == "Before", "Undo did not restore text.");
            Click(FindButton(editor, "Redo")); await Pulse(); Require(rich.Text == "Before after", "Redo did not restore inserted text.");
        });
        await Run("Optional host effect/layout callbacks preserve cancellation and accept copies", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Callback document")); await Pulse();
            Require(!FindButton(editor, "Effects").IsVisible && !FindButton(editor, "Layout").IsVisible, "Business callback buttons are visible without host implementations.");
            var before = editor.GetDocument(); int calls = 0;
            editor.EffectsEditor = document => { calls++; return Task.FromResult<RichTextDocument?>(null); }; await Pulse();
            Click(FindButton(editor, "Effects")); await Pulse(); Require(calls == 1 && editor.GetDocument() == before, "Cancelling an effect callback changed the document.");
            editor.EffectsEditor = document => Task.FromResult<RichTextDocument?>(document with { BinaryTextColor = true });
            Click(FindButton(editor, "Effects")); await Pulse(); Require(editor.BinaryTextColor && editor.GetDocument().Rtf == before.Rtf, "Accepted callback copy was not applied.");
            editor.LayoutEditor = document => Task.FromResult<RichTextDocument?>(document with { Rtf = "Layout callback accepted" }); await Pulse();
            Click(FindButton(editor, "Layout")); await Pulse(); Require(rich.Text == "Layout callback accepted", "Layout callback result was not loaded.");
            editor.EffectsEditor = null; editor.LayoutEditor = null;
        });
        await Run("Host callback errors are reported without destroying the editor", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Keep this document")); await Pulse(); var before = editor.GetDocument(); Exception? reported = null;
            void Error(Exception error) => reported = error; editor.Error += Error;
            try
            {
                editor.EffectsEditor = _ => throw new IOException("Verification callback failure"); await Pulse(); Click(FindButton(editor, "Effects")); await Pulse();
                Require(reported is IOException && editor.GetDocument() == before && !rich.IsDisposed, "Host callback error was not isolated and reported.");
            }
            finally { editor.Error -= Error; editor.EffectsEditor = null; }
        });
        await Run("Pending asynchronous host edit is read-only and restores input after cancellation", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Pending callback")); await Pulse(); var before = editor.GetDocument();
            var completion = new TaskCompletionSource<RichTextDocument?>(TaskCreationOptions.RunContinuationsAsynchronously);
            editor.EffectsEditor = _ => completion.Task; await Pulse(); Click(FindButton(editor, "Effects")); await Pulse();
            Require(rich.ReadOnly && !FindButton(editor, "AlignCenter").IsEffectivelyEnabled, "Editor remains interactive while an extension edit owns the document.");
            completion.SetResult(null); await Pulse(); Require(!rich.ReadOnly && FindButton(editor, "AlignCenter").IsEffectivelyEnabled && editor.GetDocument() == before, "Cancelling the pending callback did not restore input or changed the document.");
            editor.EffectsEditor = null;
        });
        await Run("Modal Cancel returns null and preserves caller document", async () =>
        {
            var original = MixedDocument(); var copy = original with { }; var pending = RichTextEditorDialog.ShowAsync(window, original); await Pulse(); var dialog = DialogWindow(window);
            var draft = dialog.GetVisualDescendants().OfType<RichTextEditor>().Single(); draft.NativeEditor.AppendText(" discarded"); draft.BinaryTextColor = true; draft.CommitFormatting();
            Click(FindButton(dialog, "DialogCancel")); var result = await pending;
            Require(result is null && original == copy && !original.BinaryTextColor, "Cancel mutated the input document.");
        });
        await Run("Modal OK returns the edited document copy", async () =>
        {
            var original = MixedDocument(); var pending = RichTextEditorDialog.ShowAsync(window, original); await Pulse(); var dialog = DialogWindow(window);
            var draft = dialog.GetVisualDescendants().OfType<RichTextEditor>().Single(); draft.NativeEditor.AppendText(" accepted"); draft.BinaryTextColor = true; draft.CommitFormatting();
            Click(FindButton(dialog, "DialogOK")); var result = await pending; Require(result is not null && result.BinaryTextColor && result.Rtf != original.Rtf, "OK did not return the edited copy.");
            using var loaded = new Forms.RichTextBox { Rtf = result!.Rtf }; Require(loaded.Text.EndsWith(" accepted", StringComparison.Ordinal), "Accepted RTF does not contain the edit.");
            Require(!original.BinaryTextColor, "OK mutated caller metadata in place.");
        });
        await Run("Escape from the native RichEdit cancels its modal document copy", async () =>
        {
            var original = MixedDocument(); var pending = RichTextEditorDialog.ShowAsync(window, original); await Pulse(); var dialog = DialogWindow(window);
            var draft = dialog.GetVisualDescendants().OfType<RichTextEditor>().Single(); draft.FocusEditor(); draft.NativeEditor.AppendText(" discarded by Escape"); draft.CommitFormatting();
            var onKeyDown = typeof(Forms.Control).GetMethod("OnKeyDown", BindingFlags.Instance | BindingFlags.NonPublic) ?? throw new InvalidOperationException("Native key-down entry point was not found.");
            var key = new Forms.KeyEventArgs(Forms.Keys.Escape); onKeyDown.Invoke(draft.NativeEditor, [key]);
            Require(await pending is null && key.Handled && key.SuppressKeyPress, "Native Escape did not cancel or was passed through to the document.");
        });
        await Run("Tab detach/reattach preserves HWND, selection, document and undo", async () =>
        {
            editor.LoadDocument(new RichTextDocument("Keep selection")); await Pulse(); rich.Select(rich.TextLength, 0); rich.SelectedText = " and undo"; editor.CommitFormatting();
            rich.Select(2, 4); string rtf = editor.GetDocument().Rtf; IntPtr handle = rich.Handle;
            window.Content = null; var page = new TabItem { Header = "Editor", Content = editor }; var tabs = new TabControl { ItemsSource = new[] { page, new TabItem { Header = "Other", Content = new TextBlock { Text = "Temporarily detached" } } }, SelectedIndex = 0 }; window.Content = tabs; await Pulse();
            tabs.SelectedIndex = 1; await Pulse(); Require(!rich.IsDisposed && editor.GetDocument().Rtf == rtf, "Temporary tab detachment destroyed RTF.");
            tabs.SelectedIndex = 0; await Pulse(); Require(rich.Handle == handle && rich.SelectionStart == 2 && rich.SelectionLength == 4 && rich.CanUndo, "Reattaching replaced HWND, selection or undo history.");
            page.Content = null; window.Content = null; window.Content = editor; await Pulse();
        });
        await Run("Dispose is explicit and idempotent for owned native resources", async () =>
        {
            var temporary = new RichTextEditor(); window.Content = temporary; await Pulse(); var native = temporary.NativeEditor; Require(native.IsHandleCreated, "Disposable fixture was not attached.");
            temporary.Dispose(); temporary.Dispose(); Require(native.IsDisposed, "Dispose did not release owned RichEdit.");
            window.Content = editor; await Pulse();
        });
        await Run("Actual standalone dark editor capture", async () =>
        {
            editor.LoadDocument(MixedDocument()); editor.NativeEditor.Select(0, 0); Click(FindButton(editor, "AlignCenter")); await Pulse();
            Capture(window, editor, Path.Combine(output, "editor.png")); Require(new FileInfo(Path.Combine(output, "editor.png")).Length > 2000, "Capture is unexpectedly empty.");
        });
        int failed = cases.Count(test => !test.Passed);
        File.WriteAllText(Path.Combine(output, "results.json"), JsonSerializer.Serialize(new
        {
            module = "dotWYSIWYG", framework = "Avalonia 12.1.4", target = "net10.0-windows", renderScaling = window.RenderScaling,
            passed = cases.Count - failed, failed, total = cases.Count,
            clipboardTestsRun = false, realDeviceOperations = false,
            captureMethod = "Real Avalonia visual tree plus the independently printed native RichEdit HWND surface; not a browser mockup",
            cases
        }, new JsonSerializerOptions { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase }));
        if (failed > 0) { Program.Result = 1; throw new InvalidOperationException($"{failed}/{cases.Count} dotWYSIWYG checks failed. See results.json."); }
    }

    private static RichTextDocument MixedDocument()
    {
        using var rich = new Forms.RichTextBox { Font = new Drawing.Font("Tahoma", 11), ForeColor = Drawing.Color.Lime, Text = "Alpha ����\nMixed RTF" };
        rich.Select(0, 5); using var first = new Drawing.Font("Arial", 14, Drawing.FontStyle.Bold); rich.SelectionFont = first; rich.SelectionColor = Drawing.Color.Red;
        rich.Select(6, 2); using var second = new Drawing.Font("Microsoft YaHei UI", 12, Drawing.FontStyle.Italic); rich.SelectionFont = second; rich.SelectionColor = Drawing.Color.Blue;
        rich.Select(0, 0); rich.SelectionAlignment = Forms.HorizontalAlignment.Center;
        rich.Select(rich.TextLength - 1, 0); rich.SelectionAlignment = Forms.HorizontalAlignment.Right;
        return new RichTextDocument(rich.Rtf ?? "");
    }

    private static void Capture(Window window, RichTextEditor editor, string path)
    {
        int width = Math.Max(1, (int)Math.Round(window.Bounds.Width * window.RenderScaling)), height = Math.Max(1, (int)Math.Round(window.Bounds.Height * window.RenderScaling));
        using (var bitmap = new RenderTargetBitmap(new PixelSize(width, height), new Vector(96 * window.RenderScaling, 96 * window.RenderScaling))) { bitmap.Render(window); bitmap.Save(path, new PngBitmapEncoderOptions()); }
        var host = editor.NativeHost; var native = editor.NativeEditor; var position = host.TranslatePoint(new Point(), window);
        if (position is null || !native.IsHandleCreated) throw new InvalidOperationException("Cannot capture an unattached RichEdit.");
        host.RefreshNativeSurface(); using var encoded = new MemoryStream(File.ReadAllBytes(path)); using var composed = new Drawing.Bitmap(encoded);
        using (var graphics = Drawing.Graphics.FromImage(composed))
        using (var child = new Drawing.Bitmap(Math.Max(1, native.Width), Math.Max(1, native.Height)))
        {
            using (var childGraphics = Drawing.Graphics.FromImage(child))
            {
                childGraphics.Clear(native.BackColor); var dc = childGraphics.GetHdc();
                try { SendMessage(native.Handle, 0x0318, dc, new IntPtr(0x04 | 0x08 | 0x10)); } finally { childGraphics.ReleaseHdc(dc); }
            }
            var visible = new Rect(position.Value, host.Bounds.Size).Intersect(new Rect(window.Bounds.Size));
            graphics.SetClip(new Drawing.RectangleF((float)(visible.X * window.RenderScaling), (float)(visible.Y * window.RenderScaling), (float)(visible.Width * window.RenderScaling), (float)(visible.Height * window.RenderScaling)));
            graphics.DrawImageUnscaled(child, (int)Math.Round(position.Value.X * window.RenderScaling), (int)Math.Round(position.Value.Y * window.RenderScaling));
        }
        string temporary = path + ".tmp.png"; composed.Save(temporary, Drawing.Imaging.ImageFormat.Png); File.Move(temporary, path, true);
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
}
