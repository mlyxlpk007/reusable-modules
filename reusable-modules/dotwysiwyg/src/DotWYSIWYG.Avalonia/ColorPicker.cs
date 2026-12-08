using System;
using System.Globalization;
using System.Threading.Tasks;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using Drawing = System.Drawing;

namespace DotWYSIWYG;

/// <summary>Small native Avalonia RGB/hex picker; no iCreate dialog or Windows Forms color-dialog dependency.</summary>
internal static class ColorPicker
{
    public static Task<Drawing.Color?> ShowAsync(Window owner, Drawing.Color initial)
    {
        var window = new Window { Title = "Text color", Name = "TextColorDialog", Width = 400, Height = 340, MinWidth = 360, MinHeight = 300, CanResize = true, WindowStartupLocation = WindowStartupLocation.CenterOwner, ShowInTaskbar = false };
        var body = new StackPanel { Spacing = 12, Margin = new Thickness(20) };
        var swatch = new Border { Height = 40, CornerRadius = new CornerRadius(6), BorderBrush = Brushes.Gray, BorderThickness = new Thickness(1) };
        body.Children.Add(swatch);
        var fields = new Grid { ColumnDefinitions = new ColumnDefinitions("*,*,*"), ColumnSpacing = 8 };
        NumericUpDown Field(string name, int value, int index)
        {
            var col = new StackPanel { Spacing = 4 }; col.Children.Add(new TextBlock { Text = name });
            var field = new NumericUpDown { Name = "Color" + name, Minimum = 0, Maximum = 255, Increment = 1, Value = value, FormatString = "0" };
            col.Children.Add(field); Grid.SetColumn(col, index); fields.Children.Add(col); return field;
        }
        var red = Field("R", initial.R, 0); var green = Field("G", initial.G, 1); var blue = Field("B", initial.B, 2);
        body.Children.Add(fields);
        var hex = new TextBox { Name = "ColorHex", Text = $"#{initial.R:X2}{initial.G:X2}{initial.B:X2}", PlaceholderText = "#RRGGBB", MaxLength = 7 };
        body.Children.Add(hex);
        var error = new TextBlock { Text = "Enter six hexadecimal digits (#RRGGBB).", Foreground = Brush.Parse("#FF9B9B"), IsVisible = false, TextWrapping = TextWrapping.Wrap };
        body.Children.Add(error);
        bool changing = false;
        Drawing.Color Value() => Drawing.Color.FromArgb((int)(red.Value ?? 0), (int)(green.Value ?? 0), (int)(blue.Value ?? 0));
        void Draw(Drawing.Color color) => swatch.Background = new SolidColorBrush(Color.FromRgb(color.R, color.G, color.B));
        void NumbersChanged()
        {
            if (changing) return; changing = true;
            var color = Value(); hex.Text = $"#{color.R:X2}{color.G:X2}{color.B:X2}"; Draw(color); error.IsVisible = false; changing = false;
        }
        red.ValueChanged += (_, _) => NumbersChanged(); green.ValueChanged += (_, _) => NumbersChanged(); blue.ValueChanged += (_, _) => NumbersChanged();
        bool TryColor(out Drawing.Color result)
        {
            var text = (hex.Text ?? "").Trim().TrimStart('#');
            if (text.Length == 6 && int.TryParse(text, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int rgb))
            { result = Drawing.Color.FromArgb((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255); return true; }
            result = default; return false;
        }
        hex.TextChanged += (_, _) =>
        {
            if (changing) return;
            if (!TryColor(out var color)) { error.IsVisible = true; return; }
            changing = true; red.Value = color.R; green.Value = color.G; blue.Value = color.B; changing = false; Draw(color); error.IsVisible = false;
        };
        var actions = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Spacing = 8 };
        var cancel = new Button { Content = "Cancel", Name = "ColorCancel", IsCancel = true, MinWidth = 80 };
        var ok = new Button { Content = "OK", Name = "ColorOK", IsDefault = true, MinWidth = 80 };
        cancel.Click += (_, _) => window.Close(null);
        ok.Click += (_, _) => { if (TryColor(out var value)) window.Close((Drawing.Color?)value); else error.IsVisible = true; };
        actions.Children.Add(cancel); actions.Children.Add(ok); body.Children.Add(actions); Draw(initial); window.Content = body;
        return window.ShowDialog<Drawing.Color?>(owner);
    }
}
