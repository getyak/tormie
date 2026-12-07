using System.Runtime.InteropServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Windows.Graphics;
using WinRT.Interop;

namespace Tormie.Windows.App.Infrastructure;

/// <summary>
/// WinUI 3 windows do not expose Width/Height and their AppWindow works in physical pixels while
/// XAML works in device independent pixels, so the window size has to be converted.
/// </summary>
public static class WindowSizer
{
    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(nint hwnd);

    public static AppWindow GetAppWindow(Window window)
    {
        var hwnd = WindowNative.GetWindowHandle(window);
        var windowId = Win32Interop.GetWindowIdFromWindow(hwnd);
        return AppWindow.GetFromWindowId(windowId);
    }

    public static double GetScale(Window window)
    {
        var hwnd = WindowNative.GetWindowHandle(window);
        var dpi = GetDpiForWindow(hwnd);
        return dpi == 0 ? 1.0 : dpi / 96.0;
    }

    /// <summary>Sizes the window from a device independent pixel size.</summary>
    public static void SetSizeInDips(Window window, double width, double height)
    {
        var scale = GetScale(window);
        GetAppWindow(window).Resize(new SizeInt32((int)Math.Round(width * scale), (int)Math.Round(height * scale)));
    }
}
