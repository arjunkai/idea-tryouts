// Windows shell calls for Idea Tryouts's app windows, loaded by scripts/window-icon.ps1 and
// scripts/shortcut.ps1 with Add-Type.
//
// Why: Edge gives an app window at most a 32 px icon, which the taskbar stretches (blurry on a
// scaled display), and groups the window under Edge. Each Idea Tryouts window gets its own taskbar
// identity (a name, icon file and relaunch command, in the window's property store) and
// title-bar icons from agent-city.ico at the size the screen needs. The app id is the one the browser
// gives the window itself, and the shortcut and pins are given that one: a window given an id of ours a moment
// after it opened stood beside its pin and then jumped into it (the owner, 2026-12-23).
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class AgentCityShell
{
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    struct PropertyKey { public Guid FormatId; public uint PropertyId; }

    // PROPVARIANT: 24 bytes on 64-bit Windows; only VT_LPWSTR is used here.
    [StructLayout(LayoutKind.Explicit)]
    struct PropVariant
    {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Pointer;
        [FieldOffset(16)] public IntPtr Padding;
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PropertyKey key);
        [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
        [PreserveSig] int SetValue(ref PropertyKey key, ref PropVariant value);
        [PreserveSig] int Commit();
    }

    delegate bool EnumWindowsProc(IntPtr window, IntPtr data);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr instance, string name, uint type, int width, int height, uint flags);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int index, uint dpi);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref uint size);
    [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid, out IPropertyStore store);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHGetPropertyStoreFromParsingName(string path, IntPtr bindContext, int flags, ref Guid iid, out IPropertyStore store);

    static Guid PropertyStoreId = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
    static Guid AppUserModel = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
    const int RelaunchCommand = 2, RelaunchIcon = 3, RelaunchName = 4, AppId = 5;

    /// <summary>The app id the browser gave the last window found; null until one is.</summary>
    public static string WindowId;

    static readonly HashSet<IntPtr> Done = new HashSet<IntPtr>();
    static readonly Dictionary<int, IntPtr> Icons = new Dictionary<int, IntPtr>();

    /// <summary>
    /// An Idea Tryouts app window: visible, Chromium's window class, owned by msedge.exe or
    /// chrome.exe, titled "Idea Tryouts" or "<page>: Idea Tryouts" (an ordinary browser window adds " - Microsoft Edge"), or
    /// titled with its address while the page loads.
    /// </summary>
    static bool IsAppWindow(IntPtr window, string address)
    {
        if (!IsWindowVisible(window)) return false;
        var title = new StringBuilder(256);
        GetWindowText(window, title, 256);
        var text = title.ToString();
        // Each page names itself first ("Briefs: Idea Tryouts", App.tsx), so the app's name ends the title.
        if (text != "Idea Tryouts" && !text.EndsWith(": Idea Tryouts") && !text.StartsWith(address)) return false;
        var name = new StringBuilder(64);
        GetClassName(window, name, 64);
        if (name.ToString() != "Chrome_WidgetWin_1") return false;
        uint processId;
        GetWindowThreadProcessId(window, out processId);
        var process = OpenProcess(0x1000, false, processId); // PROCESS_QUERY_LIMITED_INFORMATION
        if (process == IntPtr.Zero) return false;
        try
        {
            var path = new StringBuilder(1024);
            uint size = 1024;
            if (!QueryFullProcessImageName(process, 0, path, ref size)) return false;
            var exe = path.ToString().ToLowerInvariant();
            return exe.EndsWith("\\msedge.exe") || exe.EndsWith("\\chrome.exe");
        }
        finally { CloseHandle(process); }
    }

    static void Set(IPropertyStore store, int id, string text)
    {
        var key = new PropertyKey { FormatId = AppUserModel, PropertyId = (uint)id };
        var value = new PropVariant { Type = 31, Pointer = Marshal.StringToCoTaskMemUni(text) }; // VT_LPWSTR
        try { store.SetValue(ref key, ref value); }
        finally { Marshal.FreeCoTaskMem(value.Pointer); }
    }

    static string Get(IPropertyStore store, int id)
    {
        var key = new PropertyKey { FormatId = AppUserModel, PropertyId = (uint)id };
        PropVariant value;
        if (store.GetValue(ref key, out value) != 0 || value.Type != 31) return null;
        var text = Marshal.PtrToStringUni(value.Pointer);
        Marshal.FreeCoTaskMem(value.Pointer);
        return text;
    }

    static IntPtr Icon(string ico, int size)
    {
        IntPtr handle;
        if (!Icons.TryGetValue(size, out handle))
        {
            handle = LoadImage(IntPtr.Zero, ico, 1, size, size, 0x10); // IMAGE_ICON, LR_LOADFROMFILE
            Icons[size] = handle;
        }
        return handle;
    }

    /// <summary>
    /// Give every open Idea Tryouts window its identity (once) and its icons (each time: a page
    /// that loads again sets Edge's own icon back). Returns how many windows were found.
    /// </summary>
    public static int Keep(string address, string ico, string relaunch)
    {
        int found = 0;
        EnumWindows((window, data) =>
        {
            if (!IsAppWindow(window, address)) return true;
            found++;
            if (!Done.Contains(window))
            {
                IPropertyStore store;
                if (SHGetPropertyStoreForWindow(window, ref PropertyStoreId, out store) == 0)
                {
                    try
                    {
                        WindowId = Get(store, AppId) ?? WindowId;
                        Set(store, RelaunchIcon, ico + ",0");
                        Set(store, RelaunchName, "Idea Tryouts");
                        Set(store, RelaunchCommand, relaunch);
                        store.Commit();
                        Done.Add(window);
                    }
                    finally { Marshal.ReleaseComObject(store); }
                }
            }
            uint dpi = GetDpiForWindow(window);
            if (dpi == 0) dpi = 96;
            SendMessage(window, 0x80, (IntPtr)1, Icon(ico, GetSystemMetricsForDpi(11, dpi))); // WM_SETICON, ICON_BIG, SM_CXICON
            SendMessage(window, 0x80, (IntPtr)0, Icon(ico, GetSystemMetricsForDpi(49, dpi))); // ICON_SMALL, SM_CXSMICON
            return true;
        }, IntPtr.Zero);
        return found;
    }

    [DllImport("shell32.dll")] static extern void SHChangeNotify(int what, uint flags, IntPtr a, IntPtr b);
    /// <summary>Tells the taskbar that shortcuts have new pictures (SHCNE_ASSOCCHANGED, which reads them again).</summary>
    public static void PicturesChanged() { SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); }

    /// <summary>Give a shortcut (.lnk) the app id, so a pin made from it groups with the windows.</summary>
    public static bool SetShortcutAppId(string link, string appId)
    {
        IPropertyStore store;
        if (SHGetPropertyStoreFromParsingName(link, IntPtr.Zero, 2, ref PropertyStoreId, out store) != 0) return false; // GPS_READWRITE
        try
        {
            Set(store, AppId, appId);
            return store.Commit() == 0;
        }
        finally { Marshal.ReleaseComObject(store); }
    }
}
