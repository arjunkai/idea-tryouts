// "Idea Tryouts.exe": what somebody presses to start the download on Windows (decision 644). It starts the Node that lies
// beside it with scripts/start.mjs, shows no black window, and ends as soon as the app is up. All else is in start.mjs, so
// this file hardly ever changes. scripts/windows/program.mjs makes the program with the compiler every Windows has, which
// is an old one: no newer C# than version 5.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

static class IdeaTryouts {
  const string NAME = "Idea Tryouts";
  const uint WARNING = 0x30, IN_FRONT = 0x10000;

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int MessageBoxW(IntPtr owner, string text, string caption, uint kind);

  static int Main(string[] args) {
    string folder = AppDomain.CurrentDomain.BaseDirectory;
    // Pressed inside the zip, Windows takes out this one file alone.
    if (!File.Exists(Path.Combine(folder, "scripts", "start.mjs")))
      return Say(args, "Unzip it first: right-click the file you downloaded and press Extract All. Then open Idea Tryouts from the new folder.");

    // A download brings its own Node; without one, the Node that is installed.
    string own = Path.Combine(folder, "node", "node.exe");
    var node = new ProcessStartInfo(File.Exists(own) ? own : "node.exe", "scripts\\start.mjs --app " + After(Environment.CommandLine));
    node.WorkingDirectory = folder;
    node.UseShellExecute = false;
    node.CreateNoWindow = true;
    try {
      using (var started = Process.Start(node)) {
        started.WaitForExit();
        int code = started.ExitCode;
        // With 1, start.mjs has said itself what is wrong. Anything else is Node's own end, and nobody has said a word.
        if (code != 0 && code != 1) Say(args, "Idea Tryouts couldn't start. The end of the file data\\app.log in its folder may say why.");
        return code;
      }
    } catch (Win32Exception err) {
      return Say(args, File.Exists(own)
        ? "Windows didn't let Idea Tryouts start: " + err.Message
        : "Idea Tryouts needs Node.js 24 or later, from https://nodejs.org");
    }
  }

  // What was typed after the program's own name, letter for letter: taken apart and put together again, quotes get lost.
  static string After(string line) {
    int end = line.StartsWith("\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    return end <= 0 ? "" : line.Substring(end).Trim();
  }

  // With --no-window nobody is looking at the screen, so whoever started it is told.
  static int Say(string[] args, string text) {
    if (Array.IndexOf(args, "--no-window") >= 0) Console.Error.WriteLine(text);
    else MessageBoxW(IntPtr.Zero, text, NAME, WARNING | IN_FRONT);
    return 2;
  }
}
