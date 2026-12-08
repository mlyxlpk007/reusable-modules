namespace DotWYSIWYG;

/// <summary>An immutable editor result. BinaryTextColor is renderer metadata; it never rewrites the RTF colors.</summary>
public sealed record RichTextDocument(string Rtf, bool BinaryTextColor = false);
