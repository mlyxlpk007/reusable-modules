using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Data;
using Avalonia.Input;
using Avalonia.Layout;
using Avalonia.Media;
using Avalonia.Platform.Storage;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace DotWYSIWYG;

/// <summary>
/// Reusable Avalonia RTF editor. Construct, use and dispose on the STA Avalonia UI thread.
/// Read-only snapshots and LoadDocument do not emit DocumentChanged. Raw NativeEditor
/// formatting changes must be followed by CommitFormatting; native typing commits automatically.
/// </summary>
public sealed class RichTextEditor : UserControl, IDisposable
{
    public static readonly DirectProperty<RichTextEditor, string> RtfProperty =
        AvaloniaProperty.RegisterDirect<RichTextEditor, string>(nameof(Rtf), e => e.Rtf, (e, v) => e.Rtf = v, defaultBindingMode: BindingMode.TwoWay);
    public static readonly DirectProperty<RichTextEditor, bool> BinaryTextColorProperty =
        AvaloniaProperty.RegisterDirect<RichTextEditor, bool>(nameof(BinaryTextColor), e => e.BinaryTextColor, (e, v) => e.BinaryTextColor = v, defaultBindingMode: BindingMode.TwoWay);
    private string rtf = "";
    private bool binaryTextColor, loading, disposed, busy;
    private readonly ToggleButton binary;
    private readonly Dictionary<Drawing.FontStyle, ToggleButton> toggles = [];
    private readonly TextBlock status = new() { Name = "EditorStatus", TextWrapping = TextWrapping.Wrap, Opacity = .8 };
    private readonly TextBlock error = new() { Name = "EditorError", Foreground = Brush.Parse("#FF9B9B"), TextWrapping = TextWrapping.Wrap, IsVisible = false };
    private readonly Button undo, redo, effects, layout;
    private readonly List<Control> commands = [];
    private Func<RichTextDocument, Task<RichTextDocument?>>? effectsEditor, layoutEditor;
    private RichTextDocument lastDocument = new("");

    public NativeRichTextHost NativeHost { get; }
    public Forms.RichTextBox NativeEditor => NativeHost.Editor;
    public event Action<RichTextDocument>? DocumentChanged;
    public event Action<Exception>? Error;
    public event Action<Forms.Keys>? ShortcutRequested;
    public string Rtf { get => rtf; set => LoadDocument(new(value ?? "", binaryTextColor)); }
    public bool BinaryTextColor
    {
        get => binaryTextColor;
        set
        {
            ThrowIfDisposed();
            if (!SetAndRaise(BinaryTextColorProperty, ref binaryTextColor, value)) return;
            binary.IsChecked = value;
            PublishDocument();
        }
    }
    /// <summary>Optional host-owned effect editor. Return null to cancel; absent callbacks hide their buttons.</summary>
    public Func<RichTextDocument, Task<RichTextDocument?>>? EffectsEditor
    { get => effectsEditor; set { effectsEditor = value; effects.IsVisible = value is not null; } }
    /// <summary>Optional host-owned layout editor. It operates on a detached immutable snapshot.</summary>
    public Func<RichTextDocument, Task<RichTextDocument?>>? LayoutEditor
    { get => layoutEditor; set { layoutEditor = value; layout.IsVisible = value is not null; } }

    public RichTextEditor()
    {
        Name = "RichTextEditor";
        NativeHost = new NativeRichTextHost { Name = "RichTextContent", MinHeight = 120 };
        var tools = new WrapPanel { Orientation = Orientation.Horizontal };
        var editing = new WrapPanel { Orientation = Orientation.Horizontal };
        AddAsync(tools, "Open��", "Open", OpenAsync);
        AddAsync(tools, "Save RTF��", "Save", SaveAsync);
        Add(tools, "Font��", "Font", PickFont);
        foreach (var item in new[] { ("B", "Bold", Drawing.FontStyle.Bold), ("I", "Italic", Drawing.FontStyle.Italic), ("U", "Underline", Drawing.FontStyle.Underline) })
        {
            var toggle = new ToggleButton { Content = item.Item1, Name = item.Item2, MinWidth = 32, MinHeight = 32, Margin = new Thickness(0, 0, 6, 4) };
            toggle.Click += (_, _) => Run(() => ToggleFontStyle(item.Item3));
            tools.Children.Add(toggle); commands.Add(toggle); toggles[item.Item3] = toggle;
        }
        binary = new ToggleButton { Content = "Binary RGB", Name = "BinaryColor", MinHeight = 32, Margin = new Thickness(0, 0, 6, 4), Padding = new Thickness(10, 6) };
        binary.IsCheckedChanged += (_, _) => { if (!loading) BinaryTextColor = binary.IsChecked == true; };
        ToolTip.SetTip(binary, "Renderer option: each RGB component below 100 becomes 0; 100 or above becomes 255. Editing colors remain unchanged.");
        tools.Children.Add(binary); commands.Add(binary);
        AddAsync(tools, "Color��", "Color", PickColorAsync);
        foreach (var item in new[] { ("Left", Forms.HorizontalAlignment.Left), ("Center", Forms.HorizontalAlignment.Center), ("Right", Forms.HorizontalAlignment.Right) })
            Add(tools, item.Item1, "Align" + item.Item1, () => SetAlignment(item.Item2));
        Add(editing, "Cut", "Cut", () => { NativeEditor.Cut(); CommitFormatting(); FocusEditor(); });
        Add(editing, "Copy", "Copy", () => { NativeEditor.Copy(); FocusEditor(); });
        Add(editing, "Paste", "Paste", () => { NativeEditor.Paste(); CommitFormatting(); FocusEditor(); });
        undo = Add(editing, "Undo", "Undo", Undo);
        redo = Add(editing, "Redo", "Redo", Redo);
        Add(editing, "Select all", "SelectAll", () => { NativeEditor.SelectAll(); FocusEditor(); });
        effects = AddAsync(editing, "Effects��", "Effects", () => ApplyExtensionAsync(effectsEditor)); effects.IsVisible = false;
        layout = AddAsync(editing, "Layout��", "Layout", () => ApplyExtensionAsync(layoutEditor)); layout.IsVisible = false;
        var body = new Grid { RowDefinitions = new RowDefinitions("Auto,Auto,*,Auto,Auto"), RowSpacing = 8 };
        body.Children.Add(tools); Grid.SetRow(editing, 1); body.Children.Add(editing);
        var surface = new Border { Background = Brushes.Black, BorderBrush = Brush.Parse("#4D577E"), BorderThickness = new Thickness(1), Padding = new Thickness(8), Child = NativeHost };
        Grid.SetRow(surface, 2); body.Children.Add(surface); Grid.SetRow(status, 3); body.Children.Add(status); Grid.SetRow(error, 4); body.Children.Add(error);
        Content = body;
        NativeHost.RtfChanged += _ => { PublishDocument(); UpdateState(); };
        NativeHost.GlobalShortcutRequested += key =>
        {
            if (key == (Forms.Keys.Control | Forms.Keys.O)) RunAsync(OpenAsync);
            else if (key == (Forms.Keys.Control | Forms.Keys.S)) RunAsync(SaveAsync);
            else ShortcutRequested?.Invoke(key);
        };
        NativeEditor.SelectionChanged += (_, _) => UpdateState();
        NativeEditor.KeyUp += (_, _) => CommitFormatting();
        AddHandler(KeyDownEvent, (_, e) =>
        {
            if (!e.KeyModifiers.HasFlag(KeyModifiers.Control) || e.Key is not (Key.O or Key.S)) return;
            e.Handled = true; RunAsync(e.Key == Key.O ? OpenAsync : SaveAsync);
        });
        LoadDocument(new(""));
    }

    public RichTextDocument GetDocument() { ThrowIfDisposed(); return new(NativeEditor.Rtf ?? "", binaryTextColor); }
    public void LoadDocument(RichTextDocument document)
    {
        ThrowIfDisposed(); ArgumentNullException.ThrowIfNull(document);
        loading = true;
        try
        {
            NativeHost.LoadContent(document.Rtf ?? "");
            SetAndRaise(RtfProperty, ref rtf, NativeEditor.Rtf ?? "");
            SetAndRaise(BinaryTextColorProperty, ref binaryTextColor, document.BinaryTextColor);
            binary.IsChecked = binaryTextColor;
            lastDocument = GetDocument();
        }
        finally { loading = false; }
        UpdateState();
    }
    public void CommitFormatting() { ThrowIfDisposed(); NativeHost.CommitFormatting(); UpdateState(); }
    public void FocusEditor() { ThrowIfDisposed(); NativeHost.FocusEditor(); }
    public void SetAlignment(Forms.HorizontalAlignment alignment) { ThrowIfDisposed(); NativeEditor.SelectionAlignment = alignment; CommitFormatting(); FocusEditor(); }
    public void SetTextColor(Drawing.Color color) { ThrowIfDisposed(); NativeEditor.SelectionColor = color; CommitFormatting(); FocusEditor(); }
    public void ToggleFontStyle(Drawing.FontStyle style)
    {
        ThrowIfDisposed();
        using var selectionFont = NativeEditor.SelectionFont;
        var font = selectionFont ?? NativeEditor.Font;
        using var selected = new Drawing.Font(font, font.Style ^ style);
        NativeEditor.SelectionFont = selected; CommitFormatting(); FocusEditor();
    }
    public void Undo() { ThrowIfDisposed(); NativeEditor.Undo(); CommitFormatting(); FocusEditor(); }
    public void Redo() { ThrowIfDisposed(); NativeEditor.Redo(); CommitFormatting(); FocusEditor(); }
    public void LoadFile(string path)
    {
        ThrowIfDisposed(); ArgumentException.ThrowIfNullOrWhiteSpace(path);
        var extension = Path.GetExtension(path);
        if (!extension.Equals(".rtf", StringComparison.OrdinalIgnoreCase) && !extension.Equals(".txt", StringComparison.OrdinalIgnoreCase))
            throw new NotSupportedException("Only .txt and .rtf files are supported.");
        // Native RichEdit reads RTF code pages and binary sections. TXT is always literal text,
        // including files whose contents happen to start with the RTF signature.
        using var input = new Forms.RichTextBox { Font = NativeEditor.Font, ForeColor = NativeEditor.ForeColor, BackColor = NativeEditor.BackColor };
        if (extension.Equals(".rtf", StringComparison.OrdinalIgnoreCase)) input.LoadFile(path, Forms.RichTextBoxStreamType.RichText);
        else input.Text = File.ReadAllText(path);
        LoadDocument(new(input.Rtf ?? "", binaryTextColor));
    }
    public void SaveFile(string path)
    {
        ThrowIfDisposed(); ArgumentException.ThrowIfNullOrWhiteSpace(path);
        var extension = Path.GetExtension(path);
        if (extension.Equals(".txt", StringComparison.OrdinalIgnoreCase)) File.WriteAllText(path, NativeEditor.Text);
        else if (extension.Equals(".rtf", StringComparison.OrdinalIgnoreCase)) NativeEditor.SaveFile(path, Forms.RichTextBoxStreamType.RichText);
        else throw new NotSupportedException("Only .txt and .rtf files are supported.");
    }

    private void PublishDocument()
    {
        if (loading || disposed) return;
        var document = GetDocument(); SetAndRaise(RtfProperty, ref rtf, document.Rtf);
        if (document == lastDocument) return;
        lastDocument = document; DocumentChanged?.Invoke(document);
    }
    private async Task ApplyExtensionAsync(Func<RichTextDocument, Task<RichTextDocument?>>? edit)
    {
        if (edit is null) return;
        CommitFormatting(); var result = await edit(GetDocument());
        if (result is null || disposed || result == GetDocument()) return;
        // Accepted host edits are one replacement; cancelled edits leave the current document intact.
        var previous = lastDocument;
        LoadDocument(result); lastDocument = previous; PublishDocument();
    }
    private void UpdateState()
    {
        if (disposed) return;
        using var font = NativeEditor.SelectionFont;
        foreach (var pair in toggles) pair.Value.IsChecked = font is not null && (font.Style & pair.Key) != 0;
        undo.IsEnabled = !busy && NativeEditor.CanUndo; redo.IsEnabled = !busy && NativeEditor.CanRedo;
        status.Text = $"{NativeEditor.TextLength} characters �� {NativeEditor.Lines.Length} lines �� " + (font is null ? "Mixed fonts" : $"{font.Name} {font.SizeInPoints:0.#} pt") + "  |  Ctrl+O Open �� Ctrl+S Save";
    }
    private Button Add(Panel parent, string text, string name, Action click)
    {
        var button = NewButton(text, name); button.Click += (_, _) => Run(click); parent.Children.Add(button); return button;
    }
    private Button AddAsync(Panel parent, string text, string name, Func<Task> click)
    {
        var button = NewButton(text, name); button.Click += (_, _) => RunAsync(click); parent.Children.Add(button); return button;
    }
    private Button NewButton(string text, string name)
    {
        var button = new Button { Content = text, Name = name, MinHeight = 32, Margin = new Thickness(0, 0, 6, 4), Padding = new Thickness(10, 6), CornerRadius = new CornerRadius(6) };
        commands.Add(button); return button;
    }
    private void Run(Action action) { try { action(); error.IsVisible = false; } catch (Exception ex) when (ex is not OutOfMemoryException) { Report(ex); } }
    private async void RunAsync(Func<Task> action)
    {
        if (disposed || busy) return;
        busy = true; bool previousReadOnly = NativeEditor.ReadOnly; NativeEditor.ReadOnly = true;
        foreach (var command in commands) command.IsEnabled = false;
        try { await action(); if (!disposed) error.IsVisible = false; }
        catch (Exception ex) when (ex is not OutOfMemoryException) { if (!disposed) Report(ex); }
        finally { if (!disposed) { busy = false; NativeEditor.ReadOnly = previousReadOnly; foreach (var command in commands) command.IsEnabled = true; UpdateState(); } }
    }
    private void Report(Exception ex) { error.Text = ex.Message; error.IsVisible = true; Error?.Invoke(ex); }
    private Window Owner() => TopLevel.GetTopLevel(this) as Window ?? throw new InvalidOperationException("Attach the editor to an Avalonia Window before showing a picker.");
    private async Task OpenAsync()
    {
        var files = await Owner().StorageProvider.OpenFilePickerAsync(new FilePickerOpenOptions { Title = "Open text / RTF", FileTypeFilter = [new FilePickerFileType("Text / RTF") { Patterns = ["*.txt", "*.rtf"] }] });
        if (files.FirstOrDefault()?.TryGetLocalPath() is { } path)
        { var previous = lastDocument; LoadFile(path); lastDocument = previous; PublishDocument(); FocusEditor(); }
    }
    private async Task SaveAsync()
    {
        var file = await Owner().StorageProvider.SaveFilePickerAsync(new FilePickerSaveOptions { Title = "Save RTF", SuggestedFileName = "Text.rtf", DefaultExtension = "rtf", FileTypeChoices = [new FilePickerFileType("Rich text") { Patterns = ["*.rtf"] }] });
        if (file?.TryGetLocalPath() is { } path) SaveFile(path);
    }
    private void PickFont()
    {
        using var selectionFont = NativeEditor.SelectionFont;
        using var picker = new Forms.FontDialog { Font = selectionFont ?? NativeEditor.Font, Color = NativeEditor.SelectionColor, ShowColor = true };
        var handle = Owner().TryGetPlatformHandle()?.Handle ?? IntPtr.Zero;
        var result = handle == IntPtr.Zero ? picker.ShowDialog() : picker.ShowDialog(new NativeOwner(handle));
        if (result != Forms.DialogResult.OK) return;
        NativeEditor.SelectionFont = picker.Font; SetTextColor(picker.Color);
    }
    private async Task PickColorAsync()
    {
        var chosen = await ColorPicker.ShowAsync(Owner(), NativeEditor.SelectionColor);
        if (chosen is { } color && !disposed) SetTextColor(color);
    }
    private void ThrowIfDisposed() => ObjectDisposedException.ThrowIf(disposed, this);
    public void Dispose()
    {
        if (disposed) return; disposed = true; NativeHost.Dispose();
        DocumentChanged = null; Error = null; ShortcutRequested = null; GC.SuppressFinalize(this);
    }
    private sealed class NativeOwner(IntPtr handle) : Forms.IWin32Window { public IntPtr Handle { get; } = handle; }
}
