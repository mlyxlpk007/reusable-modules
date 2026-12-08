using System;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Input;
using Avalonia.Layout;

namespace DotWYSIWYG;

/// <summary>Modal editor. OK returns a detached document; Cancel, Escape and window Close return null.</summary>
public static class RichTextEditorDialog
{
    public static async Task<RichTextDocument?> ShowAsync(Window owner, RichTextDocument original, Action<RichTextEditor>? configure = null)
    {
        ArgumentNullException.ThrowIfNull(owner); ArgumentNullException.ThrowIfNull(original);
        using var editor = new RichTextEditor { Name = "DialogEditor" }; editor.LoadDocument(original);
        configure?.Invoke(editor);
        var window = new Window { Title = "dotWYSIWYG", Name = "EditorDialog", Width = 1080, Height = 720, MinWidth = 640, MinHeight = 420, WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false };
        var grid = new Grid { RowDefinitions = new RowDefinitions("*,Auto"), Margin = new Thickness(20), RowSpacing = 16 };
        grid.Children.Add(editor);
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Spacing = 8 };
        var cancel = new Button { Content = "Cancel", Name = "DialogCancel", IsCancel = true, MinWidth = 88 };
        var ok = new Button { Content = "OK", Name = "DialogOK", IsDefault = true, MinWidth = 88 };
        cancel.Click += (_, _) => window.Close(null); ok.Click += (_, _) => { editor.CommitFormatting(); window.Close(editor.GetDocument()); };
        actions.Children.Add(cancel); actions.Children.Add(ok); Grid.SetRow(actions, 1); grid.Children.Add(actions); window.Content = grid;
        window.Opened += (_, _) => editor.FocusEditor();
        window.KeyDown += (_, e) => { if (e.Key == Key.Escape) { window.Close(null); e.Handled = true; } };
        editor.NativeEditor.KeyDown += (_, e) =>
        {
            if (e.KeyCode != System.Windows.Forms.Keys.Escape) return;
            e.Handled = true; e.SuppressKeyPress = true; window.Close(null);
        };
        return await window.ShowDialog<RichTextDocument?>(owner);
    }
}
