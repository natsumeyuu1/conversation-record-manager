using Microsoft.Win32;
using System.Diagnostics;
using System.Net;
using System.Text.RegularExpressions;

namespace ChatTaskManager;

internal static class Program
{
    private const string MutexName = "Local\\CodexChatTaskManagerTray";

    [STAThread]
    private static void Main(string[] args)
    {
        using var mutex = new Mutex(true, MutexName, out var isFirstInstance);
        if (!isFirstInstance)
        {
            TrayApplicationContext.SignalExistingInstance(args.Contains("--exit", StringComparer.OrdinalIgnoreCase) ? (byte)2 : (byte)1);
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new TrayApplicationContext(args.Contains("--background", StringComparer.OrdinalIgnoreCase)));
    }
}

internal sealed class TrayApplicationContext : ApplicationContext
{
    private const string PipeName = "CodexChatTaskManagerTrayPipe";
    private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "CodexChatTaskManager";
    private const int DefaultPort = 3217;

    private readonly string _appRoot = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
    private readonly NotifyIcon _notifyIcon;
    private readonly ToolStripMenuItem _openItem;
    private readonly ToolStripMenuItem _restartItem;
    private readonly ToolStripMenuItem _startupItem;
    private readonly CancellationTokenSource _lifetime = new();
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(2) };
    private Process? _serviceProcess;
    private int _port = DefaultPort;
    private bool _exiting;
    private bool _suppressStartupChange;

    internal TrayApplicationContext(bool backgroundStart)
    {
        var iconPath = Path.Combine(_appRoot, "app.ico");
        var icon = File.Exists(iconPath) ? new Icon(iconPath) : SystemIcons.Application;

        _openItem = new ToolStripMenuItem("在当前 ChatGPT 对话中显示", null, async (_, _) => await ShowInChatGptAsync());
        var externalBrowserItem = new ToolStripMenuItem("用系统浏览器打开", null, async (_, _) => await OpenInExternalBrowserAsync());
        _restartItem = new ToolStripMenuItem("重启本地服务", null, async (_, _) => await RestartServiceAsync(openAfterRestart: false));
        _startupItem = new ToolStripMenuItem("开机启动") { CheckOnClick = true, Checked = IsStartupEnabled() };
        _startupItem.CheckedChanged += (_, _) =>
        {
            if (!_suppressStartupChange) SetStartupEnabled(_startupItem.Checked);
        };

        var shortcutItem = new ToolStripMenuItem("创建开始菜单快捷方式", null, (_, _) => CreateStartMenuShortcut(showResult: true));
        var exitItem = new ToolStripMenuItem("退出", null, async (_, _) => await ExitAsync());
        var menu = new ContextMenuStrip();
        menu.Items.AddRange([
            _openItem,
            externalBrowserItem,
            _restartItem,
            new ToolStripSeparator(),
            _startupItem,
            shortcutItem,
            new ToolStripSeparator(),
            exitItem,
        ]);

        _notifyIcon = new NotifyIcon
        {
            Icon = icon,
            Text = "对话记录管理器",
            ContextMenuStrip = menu,
            Visible = true,
        };
        _notifyIcon.DoubleClick += async (_, _) => await ShowInChatGptAsync();

        CreateStartMenuShortcut(showResult: false);
        _ = ListenForActivationAsync(_lifetime.Token);
        _ = StartServiceAsync(openWhenReady: !backgroundStart);
    }

    internal static void SignalExistingInstance(byte command)
    {
        try
        {
            using var client = new System.IO.Pipes.NamedPipeClientStream(".", PipeName, System.IO.Pipes.PipeDirection.Out);
            client.Connect(700);
            client.WriteByte(command);
        }
        catch
        {
            // The existing instance may still be starting; silently leave it as the owner.
        }
    }

    private async Task ListenForActivationAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            try
            {
                await using var server = new System.IO.Pipes.NamedPipeServerStream(
                    PipeName,
                    System.IO.Pipes.PipeDirection.In,
                    1,
                    System.IO.Pipes.PipeTransmissionMode.Byte,
                    System.IO.Pipes.PipeOptions.Asynchronous);
                await server.WaitForConnectionAsync(cancellationToken);
                var command = server.ReadByte();
                BeginInvoke(command == 2
                    ? async () => await ExitAsync()
                    : async () => await ShowInChatGptAsync());
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch
            {
                await Task.Delay(500, cancellationToken);
            }
        }
    }

    private void BeginInvoke(Func<Task> action)
    {
        if (_notifyIcon.ContextMenuStrip is { IsHandleCreated: true } control)
        {
            control.BeginInvoke(async () => await action());
        }
        else
        {
            _ = action();
        }
    }

    private async Task ShowInChatGptAsync()
    {
        _openItem.Enabled = false;
        try
        {
            if (!await EnsureServiceAsync()) return;
            var managerUrl = $"http://127.0.0.1:{_port}/";
            var hostThreadPath = Path.Combine(_appRoot, "browser-host-thread.txt");
            var hostThreadId = File.Exists(hostThreadPath) ? File.ReadAllText(hostThreadPath).Trim() : string.Empty;
            if (!Guid.TryParse(hostThreadId, out _))
            {
                throw new InvalidOperationException("browser-host-thread.txt 中没有有效的 ChatGPT 对话 ID。");
            }
            var deepLink = $"codex://threads/{hostThreadId}?browserUrl={Uri.EscapeDataString(managerUrl)}";
            Process.Start(new ProcessStartInfo(deepLink) { UseShellExecute = true });
        }
        catch (Exception error)
        {
            ShowError("无法打开管理器", error.Message);
        }
        finally
        {
            _openItem.Enabled = true;
        }
    }

    private async Task OpenInExternalBrowserAsync()
    {
        try
        {
            if (!await EnsureServiceAsync()) return;
            Process.Start(new ProcessStartInfo($"http://127.0.0.1:{_port}/") { UseShellExecute = true });
        }
        catch (Exception error)
        {
            ShowError("无法打开管理器", error.Message);
        }
    }

    private async Task<bool> EnsureServiceAsync()
    {
        if (await IsHealthyAsync(_port)) return true;
        await StartServiceAsync(openWhenReady: false);
        return await IsHealthyAsync(_port);
    }

    private async Task StartServiceAsync(bool openWhenReady)
    {
        if (_exiting || (_serviceProcess is { HasExited: false })) return;

        var startScript = Path.Combine(_appRoot, "start.ps1");
        if (!File.Exists(startScript))
        {
            ShowError("无法启动本地服务", "缺少 start.ps1。请保留完整程序目录。 ");
            return;
        }

        var startInfo = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = $"-NoProfile -ExecutionPolicy Bypass -File \"{startScript}\"",
            WorkingDirectory = _appRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        startInfo.Environment["NO_OPEN"] = "1";
        startInfo.Environment["CHAT_MANAGER_PORT"] = DefaultPort.ToString();

        _serviceProcess = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
        _serviceProcess.OutputDataReceived += (_, args) =>
        {
            if (args.Data is null) return;
            var match = Regex.Match(args.Data, @"http://127\.0\.0\.1:(\d+)");
            if (match.Success && int.TryParse(match.Groups[1].Value, out var port)) _port = port;
        };
        _serviceProcess.Exited += (_, _) =>
        {
            if (_exiting) return;
            _notifyIcon.Text = "对话记录管理器（服务已停止）";
        };
        _serviceProcess.Start();
        _serviceProcess.BeginOutputReadLine();
        _serviceProcess.BeginErrorReadLine();

        for (var attempt = 0; attempt < 60; attempt++)
        {
            for (var port = DefaultPort; port <= DefaultPort + 20; port++)
            {
                if (!await IsHealthyAsync(port)) continue;
                _port = port;
                _notifyIcon.Text = "对话记录管理器";
                if (openWhenReady) await ShowInChatGptAsync();
                return;
            }
            await Task.Delay(250);
        }

        ShowError("本地服务启动失败", "未能在 15 秒内连接到管理器。可从托盘菜单重启服务。 ");
    }

    private async Task<bool> IsHealthyAsync(int port)
    {
        try
        {
            using var response = await _http.GetAsync($"http://127.0.0.1:{port}/api/threads");
            return response.StatusCode == HttpStatusCode.OK;
        }
        catch
        {
            return false;
        }
    }

    private async Task RestartServiceAsync(bool openAfterRestart)
    {
        _restartItem.Enabled = false;
        try
        {
            StopOwnedService();
            await Task.Delay(300);
            await StartServiceAsync(openAfterRestart);
        }
        finally
        {
            _restartItem.Enabled = true;
        }
    }

    private void StopOwnedService()
    {
        if (_serviceProcess is null) return;
        try
        {
            if (!_serviceProcess.HasExited) _serviceProcess.Kill(entireProcessTree: true);
            _serviceProcess.WaitForExit(3000);
        }
        catch
        {
            // Windows will finish releasing child handles on process exit.
        }
        finally
        {
            _serviceProcess.Dispose();
            _serviceProcess = null;
        }
    }

    private bool IsStartupEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKeyPath);
        return key?.GetValue(RunValueName) is string value
            && value.Contains(Environment.ProcessPath ?? string.Empty, StringComparison.OrdinalIgnoreCase);
    }

    private void SetStartupEnabled(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKeyPath);
            if (enabled)
            {
                key.SetValue(RunValueName, $"\"{Environment.ProcessPath}\" --background");
            }
            else
            {
                key.DeleteValue(RunValueName, throwOnMissingValue: false);
            }
        }
        catch (Exception error)
        {
            _suppressStartupChange = true;
            try
            {
                _startupItem.Checked = !enabled;
            }
            finally
            {
                _suppressStartupChange = false;
            }
            ShowError("无法修改开机启动", error.Message);
        }
    }

    private void CreateStartMenuShortcut(bool showResult)
    {
        try
        {
            var programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            var shortcutPath = Path.Combine(programs, "对话记录管理器.lnk");
            var shellType = Type.GetTypeFromProgID("WScript.Shell") ?? throw new InvalidOperationException("Windows 快捷方式组件不可用。");
            dynamic shell = Activator.CreateInstance(shellType)!;
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = Environment.ProcessPath;
            shortcut.WorkingDirectory = _appRoot;
            shortcut.IconLocation = $"{Environment.ProcessPath},0";
            shortcut.Description = "打开 Codex 对话记录管理器";
            shortcut.Save();
            if (showResult)
            {
                MessageBox.Show("已创建开始菜单快捷方式。请在开始菜单中搜索“对话记录管理器”，右键选择“固定到任务栏”。", "对话记录管理器", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }
        catch (Exception error)
        {
            if (showResult) ShowError("无法创建快捷方式", error.Message);
        }
    }

    private async Task ExitAsync()
    {
        if (_exiting) return;
        _exiting = true;
        _lifetime.Cancel();
        _notifyIcon.Visible = false;
        StopOwnedService();
        await Task.Yield();
        ExitThread();
    }

    private static void ShowError(string title, string message)
    {
        MessageBox.Show(message, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _lifetime.Cancel();
            StopOwnedService();
            _notifyIcon.Dispose();
            _http.Dispose();
            _lifetime.Dispose();
        }
        base.Dispose(disposing);
    }

}
