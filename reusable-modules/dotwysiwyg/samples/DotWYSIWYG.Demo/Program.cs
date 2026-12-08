using System;
using System.Text;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Layout;
using Avalonia.Styling;
using Avalonia.Themes.Fluent;
using DotWYSIWYG;

namespace DotWYSIWYG.Demo;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        System.Windows.Forms.Application.SetHighDpiMode(System.Windows.Forms.HighDpiMode.PerMonitorV2);
        return AppBuilder.Configure<DemoApp>().UsePlatformDetect().StartWithClassicDesktopLifetime(args);
    }
}

public sealed class DemoApp : Application
{
    public override void Initialize()
    {
        RequestedThemeVariant = ThemeVariant.Dark;
        Styles.Add(new FluentTheme());
    }

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            var editor = new RichTextEditor();
            editor.LoadDocument(new RichTextDocument("Welcome to dotWYSIWYG\n�ɸ��õ� Avalonia ���ı��༭��"));
            var state = new TextBlock { Text = "RTF document �� Windows RichEdit compatibility", Margin = new Thickness(0, 8) };
            var modal = new Button { Content = "Edit a document copy��" };
            var window = new Window
            {
                Title = "dotWYSIWYG �� standalone example", Width = 1120, Height = 760,
                MinWidth = 760, MinHeight = 480, WindowStartupLocation = WindowStartupLocation.CenterScreen
            };
            var layout = new Grid { RowDefinitions = new RowDefinitions("Auto,*,Auto"), Margin = new Thickness(18), RowSpacing = 10 };
            var heading = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 20 };
            heading.Children.Add(new TextBlock { Text = "dotWYSIWYG", FontSize = 22, FontWeight = Avalonia.Media.FontWeight.SemiBold });
            heading.Children.Add(modal); layout.Children.Add(heading);
            Grid.SetRow(editor, 1); layout.Children.Add(editor); Grid.SetRow(state, 2); layout.Children.Add(state); window.Content = layout;
            editor.DocumentChanged += _ => state.Text = $"RTF length: {editor.GetDocument().Rtf.Length} �� Binary RGB metadata: {editor.BinaryTextColor}";
            modal.Click += async (_, _) =>
            {
                var accepted = await RichTextEditorDialog.ShowAsync(window, editor.GetDocument());
                if (accepted is not null) { editor.LoadDocument(accepted); state.Text = "Accepted document copy"; }
                else state.Text = "Cancelled; original document preserved";
            };
            // These optional callbacks belong to the embedding application. The library does
            // not depend on LED programs, project XML, device services or iCreate assemblies.
            editor.EffectsEditor = async document => await AskBinaryOption(window, document);
            window.Closed += (_, _) => editor.Dispose();
            desktop.MainWindow = window;
        }
        base.OnFrameworkInitializationCompleted();
    }

    private static async Task<RichTextDocument?> AskBinaryOption(Window owner, RichTextDocument document)
    {
        var option = new CheckBox { Content = "Binary RGB render option (host metadata)", IsChecked = document.BinaryTextColor };
        var accept = new Button { Content = "OK", IsDefault = true }; var cancel = new Button { Content = "Cancel", IsCancel = true };
        var window = new Window { Title = "Host-provided effect callback", Width = 480, Height = 200, CanResize = false, WindowStartupLocation = WindowStartupLocation.CenterOwner };
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Right };
        row.Children.Add(cancel); row.Children.Add(accept);
        var body = new StackPanel { Spacing = 20, Margin = new Thickness(24) }; body.Children.Add(option); body.Children.Add(row); window.Content = body;
        accept.Click += (_, _) => window.Close(document with { BinaryTextColor = option.IsChecked == true });
        cancel.Click += (_, _) => window.Close(null);
        return await window.ShowDialog<RichTextDocument?>(owner);
    }
}
