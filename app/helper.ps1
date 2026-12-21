# Narrator's Windows helper. It runs hidden while Narrator is open and does
# the few things only Windows can: read the text you selected in another app,
# press Ctrl+C for you when an app won't share its selection, and find the
# words in a picture of your screen with the text recognition built into
# Windows. It talks to Narrator one JSON line at a time over stdin/stdout.
# It never types anything except Ctrl+C, and only when you press Narrator's
# read shortcut.

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Automation.Text;

public static class NarratorNative {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }

  static INPUT Key(ushort vk, bool up) {
    var i = new INPUT();
    i.type = 1;
    i.u.ki.wVk = vk;
    i.u.ki.dwFlags = up ? 2u : 0u;
    return i;
  }

  // Shift, Ctrl, Alt, left and right Windows keys
  static readonly int[] Mods = { 0x10, 0x11, 0x12, 0x5B, 0x5C };
  public static bool ModsDown() {
    foreach (var v in Mods) if ((GetAsyncKeyState(v) & 0x8000) != 0) return true;
    return false;
  }

  // Wait until you let go of the shortcut, so Ctrl+C isn't sent as Ctrl+Alt+C.
  public static bool WaitKeysUp(int ms) {
    int end = Environment.TickCount + ms;
    while (ModsDown()) {
      if (Environment.TickCount > end) return false;
      Thread.Sleep(12);
    }
    return true;
  }

  public static string ForegroundClass() {
    var sb = new StringBuilder(256);
    GetClassName(GetForegroundWindow(), sb, sb.Capacity);
    return sb.ToString();
  }

  public static uint PressCtrlC() {
    var a = new INPUT[] { Key(0x11, false), Key(0x43, false), Key(0x43, true), Key(0x11, true) };
    return SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT)));
  }

  // Ask the app that has focus for its selected text (UI Automation). Runs on
  // its own thread with a time limit, because a busy app can stall the call.
  public static string Selection(int timeoutMs) {
    string result = null;
    var t = new Thread(() => {
      try { result = SelectionNow(); } catch { result = null; }
    });
    t.IsBackground = true;
    t.SetApartmentState(ApartmentState.MTA);
    t.Start();
    if (!t.Join(timeoutMs)) return null;
    return result;
  }

  static string SelectionNow() {
    var el = AutomationElement.FocusedElement;
    var walker = TreeWalker.ControlViewWalker;
    for (int depth = 0; el != null && depth < 8; depth++) {
      object p;
      if (el.TryGetCurrentPattern(TextPattern.Pattern, out p)) {
        var tp = (TextPattern)p;
        if (tp.SupportedTextSelection != SupportedTextSelection.None) {
          var ranges = tp.GetSelection();
          var sb = new StringBuilder();
          foreach (var r in ranges) {
            var s = r.GetText(200000);
            if (!string.IsNullOrEmpty(s)) {
              if (sb.Length > 0) sb.Append('\n');
              sb.Append(s);
            }
          }
          if (sb.Length > 0) return sb.ToString();
        }
      }
      el = walker.GetParent(el);
    }
    return "";
  }
}
'@

# ---------------------------------------------------------------- OCR ---
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Await($op, [Type]$type) {
  $task = $script:asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}

$script:engine = $null
function Get-OcrEngine {
  if ($script:engine) { return $script:engine }
  $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $e) {
    foreach ($tag in 'en-GB', 'en-US') {
      $lang = New-Object Windows.Globalization.Language $tag
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) { $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang); break }
    }
  }
  if (-not $e) { throw 'no-ocr-language' }
  $script:engine = $e
  $e
}

function Invoke-Ocr([string]$path) {
  $engine = Get-OcrEngine
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $max = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    if ($decoder.PixelWidth -gt $max -or $decoder.PixelHeight -gt $max) {
      return @{ tooBig = $true; max = $max }
    }
    $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $lines = New-Object System.Collections.ArrayList
    foreach ($l in $res.Lines) {
      $words = New-Object System.Collections.ArrayList
      foreach ($w in $l.Words) {
        $r = $w.BoundingRect
        $null = $words.Add(@{ t = $w.Text; x = [math]::Round($r.X, 1); y = [math]::Round($r.Y, 1); w = [math]::Round($r.Width, 1); h = [math]::Round($r.Height, 1) })
      }
      $null = $lines.Add(@{ words = $words.ToArray() })
    }
    $angle = $res.TextAngle
    return @{ lines = $lines.ToArray(); angle = $(if ($angle -ne $null) { [double]$angle } else { 0 }); lang = $engine.RecognizerLanguage.LanguageTag; max = $max }
  } finally {
    $stream.Dispose()
  }
}

# ----------------------------------------------------------- commands ---
function Invoke-NarratorCommand($req) {
  switch ($req.cmd) {
    'ping' { return @{ pong = $true; ps = $PSVersionTable.PSVersion.ToString() } }
    'waitKeys' {
      $ms = 1500; if ($req.ms) { $ms = [int]$req.ms }
      return @{ up = [NarratorNative]::WaitKeysUp($ms) }
    }
    'selection' {
      $ms = 1500; if ($req.ms) { $ms = [int]$req.ms }
      $t = [NarratorNative]::Selection($ms)
      return @{ text = $(if ($t -eq $null) { '' } else { $t }); timedOut = ($t -eq $null); app = [NarratorNative]::ForegroundClass() }
    }
    'copy' {
      $cls = [NarratorNative]::ForegroundClass()
      # In a terminal, Ctrl+C with nothing selected stops whatever is running.
      if ($cls -eq 'ConsoleWindowClass' -or $cls -eq 'CASCADIA_HOSTING_WINDOW_CLASS') { return @{ copied = $false; reason = 'terminal'; app = $cls } }
      $before = [NarratorNative]::GetClipboardSequenceNumber()
      $null = [NarratorNative]::PressCtrlC()
      $wait = 600; if ($req.ms) { $wait = [int]$req.ms }
      $end = [Environment]::TickCount + $wait
      while ([Environment]::TickCount -lt $end) {
        Start-Sleep -Milliseconds 20
        if ([NarratorNative]::GetClipboardSequenceNumber() -ne $before) {
          Start-Sleep -Milliseconds 60
          return @{ copied = $true; app = $cls }
        }
      }
      return @{ copied = $false; reason = 'nothing'; app = $cls }
    }
    'ocr' { return Invoke-Ocr ([string]$req.file) }
    default { throw "unknown command $($req.cmd)" }
  }
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $result = Invoke-NarratorCommand $req
    $out = @{ id = $id; ok = $true; result = $result }
  } catch {
    $out = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Depth 8 -Compress))
  [Console]::Out.Flush()
}
