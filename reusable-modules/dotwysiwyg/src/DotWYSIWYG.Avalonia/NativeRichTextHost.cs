using System;
using System.Threading;
using System.Runtime.InteropServices;
using Avalonia.Controls;
using Avalonia.Platform;
using Avalonia.Threading;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace DotWYSIWYG;

/// <summary>Hosts only the Windows RichEdit text surface; the inspector and its commands remain Avalonia controls.</summary>
public sealed class NativeRichTextHost : NativeControlHost, IDisposable
{
    private bool disposed;
    private bool refreshPending;
    private bool loading;
    private string lastRtf = "";
    private readonly Drawing.Font initialFont = new("Tahoma", 8.25f);
    public Forms.RichTextBox Editor { get; } = new()
    {
        BackColor = Drawing.Color.Black,
        ForeColor = Drawing.Color.Lime, BorderStyle = Forms.BorderStyle.None,
        DetectUrls = false, AcceptsTab = true, HideSelection = false,
        ScrollBars = Forms.RichTextBoxScrollBars.Both
    };
    public event Action<string>? RtfChanged;
    public event Action<Forms.Keys>? GlobalShortcutRequested;

    public NativeRichTextHost(string value = "")
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException("Windows RichEdit is required.");
        if (Thread.CurrentThread.GetApartmentState() != ApartmentState.STA) throw new InvalidOperationException("Create dotWYSIWYG on an STA UI thread.");
        Editor.Font = initialFont;
        Focusable = true; MinHeight = 104;
        try { if (value.StartsWith(@"{\rtf", StringComparison.Ordinal)) Editor.Rtf = value; else Editor.Text = value; }
        catch (ArgumentException) { Editor.Text = value; }
        lastRtf = Editor.Rtf ?? "";
        Editor.TextChanged += (_, _) => CommitFormatting();
        SizeChanged += (_, _) => QueueNativeRefresh();
        AttachedToVisualTree += (_, _) => QueueNativeRefresh();
        Editor.KeyDown += (_, e) =>
        {
            // A child HWND does not route key events through Avalonia's visual tree.
            // Forward only application commands; RichEdit keeps text editing shortcuts.
            if (GlobalShortcutRequested is null || e.KeyData is not
                ((Forms.Keys.Control | Forms.Keys.S) or
                 (Forms.Keys.Control | Forms.Keys.Shift | Forms.Keys.S) or
                 (Forms.Keys.Control | Forms.Keys.O) or
                 (Forms.Keys.Control | Forms.Keys.N) or Forms.Keys.F5)) return;
            e.Handled = true; e.SuppressKeyPress = true;
            GlobalShortcutRequested.Invoke(e.KeyData);
        };
    }

    public void CommitFormatting()
    {
        if (disposed || loading) return;
        string value = Editor.Rtf ?? "";
        if (value == lastRtf) return;
        lastRtf = value; RtfChanged?.Invoke(value);
    }

    public void LoadContent(string value)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        string previous = Editor.Rtf ?? "";
        loading = true;
        try
        {
            if (value.StartsWith(@"{\rtf", StringComparison.Ordinal)) Editor.Rtf = value;
            else Editor.Text = value;
            lastRtf = Editor.Rtf ?? "";
            Editor.ClearUndo();
        }
        catch
        {
            Editor.Rtf = previous;
            lastRtf = Editor.Rtf ?? "";
            throw;
        }
        finally { loading = false; }
        QueueNativeRefresh();
    }

    public void FocusEditor() { Focus(); if (!disposed) Editor.Focus(); }

    /// <summary>
    /// Refreshes the child window independently of the GPU-backed Avalonia surface.
    /// Also used before capturing a child HWND: printing its owner does not guarantee
    /// that Windows includes a freshly reattached RichEdit window.
    /// </summary>
    public void RefreshNativeSurface()
    {
        if (disposed || Editor.IsDisposed || !Editor.IsHandleCreated || !Editor.Visible) return;
        Editor.Invalidate(true);
        const uint invalidate = 0x0001, erase = 0x0004, allChildren = 0x0080, updateNow = 0x0100, frame = 0x0400;
        RedrawWindow(Editor.Handle, IntPtr.Zero, IntPtr.Zero, invalidate | erase | allChildren | updateNow | frame);
        Editor.Update();
    }

    private void QueueNativeRefresh()
    {
        if (disposed || refreshPending) return;
        refreshPending = true;
        Dispatcher.UIThread.Post(() =>
        {
            refreshPending = false;
            RefreshNativeSurface();
        }, DispatcherPriority.Loaded);
    }

    protected override IPlatformHandle CreateNativeControlCore(IPlatformHandle parent)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        Editor.CreateControl();
        var handle = Editor.Handle;
        const int styleIndex = -16, child = 0x40000000, visible = 0x10000000, clipChildren = 0x02000000, clipSiblings = 0x04000000;
        // SetParent does not adjust WS_CHILD/WS_POPUP. Establish the final child
        // styles first and prevent sibling surfaces from painting across this HWND.
        SetWindowLong(handle, styleIndex, (GetWindowLong(handle, styleIndex) | child | visible | clipChildren | clipSiblings) & unchecked((int)~0x80000000));
        SetParent(handle, parent.Handle);
        Editor.Visible = true;
        QueueNativeRefresh();
        return new PlatformHandle(handle, "HWND");
    }

    protected override void DestroyNativeControlCore(IPlatformHandle control)
    {
        // Switching inspector tabs temporarily detaches the host. Retain RichEdit's selection,
        // undo buffer and RTF until the owning inspector actually replaces/disposes this host.
        if (disposed || Editor.IsDisposed) return;
        Editor.Visible = false;
        SetParent(control.Handle, IntPtr.Zero);
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        Editor.Dispose(); initialFont.Dispose();
        GC.SuppressFinalize(this);
    }

    [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW", SetLastError = true)] private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongW", SetLastError = true)] private static extern int SetWindowLong(IntPtr window, int index, int value);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] private static extern bool RedrawWindow(IntPtr window, IntPtr updateRect, IntPtr updateRegion, uint flags);
}
