using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

namespace Tormie.Windows.EvalRunner;

/// <summary>
/// JSON-driven UI Automation driver for the installed Windows candidate.
/// Every step is an ordinary product entry point; the runner records what it
/// observed and writes one JSON Lines ledger row per declared case.
/// </summary>
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        var options = Options.Parse(args);
        if (options is null)
        {
            Console.Error.WriteLine("usage: Tormie.Windows.EvalRunner --scenario <file.json> --ledger <file.jsonl> [--run-id <id>] [--app <exe>]");
            return 2;
        }

        var runner = new Runner(options);
        try
        {
            await runner.ExecuteAsync();
            return runner.Failed == 0 ? 0 : 1;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("runner failed: " + error);
            return 3;
        }
        finally
        {
            runner.Shutdown();
        }
    }
}

public sealed class Options
{
    public required string ScenarioPath { get; init; }
    public required string LedgerPath { get; init; }
    public string RunId { get; init; } = "win-eval-" + DateTimeOffset.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
    public string? AppPath { get; init; }
    public string? AppCommit { get; init; }
    public string? ServiceCommit { get; init; }
    public string? PackageSha256 { get; init; }
    public string Configuration { get; init; } = "win11-x64";

    public static Options? Parse(string[] args)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index + 1 < args.Length; index += 2) map[args[index].TrimStart('-')] = args[index + 1];
        if (!map.TryGetValue("scenario", out var scenario) || !map.TryGetValue("ledger", out var ledger)) return null;
        return new Options
        {
            ScenarioPath = scenario,
            LedgerPath = ledger,
            RunId = map.GetValueOrDefault("run-id") ?? "win-eval-" + DateTimeOffset.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture),
            AppPath = map.GetValueOrDefault("app"),
            AppCommit = map.GetValueOrDefault("app-commit"),
            ServiceCommit = map.GetValueOrDefault("service-commit"),
            PackageSha256 = map.GetValueOrDefault("package-sha256"),
            Configuration = map.GetValueOrDefault("configuration") ?? "win11-x64"
        };
    }
}

public sealed class Runner
{
    private readonly Options _options;
    private readonly Dictionary<string, string> _variables = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Process> _processes = new(StringComparer.Ordinal);
    private readonly HttpClient _http = new();
    private AutomationElement? _window;
    private int _attachedPid;
    private StreamWriter? _ledger;
    private string? _controlToken;
    private string? _controlOrigin;

    public int Failed { get; private set; }

    public Runner(Options options)
    {
        _options = options;
        _controlOrigin = Environment.GetEnvironmentVariable("TORMIE_EVAL_CONTROL");
        _controlToken = Environment.GetEnvironmentVariable("TORMIE_EVAL_TOKEN");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(options.LedgerPath))!);
        _ledger = new StreamWriter(new FileStream(options.LedgerPath, FileMode.Append, FileAccess.Write, FileShare.Read), new UTF8Encoding(false));
        _ledger.AutoFlush = true;
    }

    public async Task ExecuteAsync()
    {
        var json = await File.ReadAllTextAsync(_options.ScenarioPath);
        using var document = JsonDocument.Parse(json);
        var steps = document.RootElement.GetProperty("steps");
        var total = steps.GetArrayLength();
        var index = 0;
        foreach (var step in steps.EnumerateArray())
        {
            index++;
            var op = step.GetProperty("op").GetString() ?? string.Empty;
            var label = step.TryGetProperty("label", out var labelElement) ? labelElement.GetString() : null;
            Console.WriteLine($"[{index}/{total}] {op}{(label is null ? string.Empty : " — " + label)}");
            try
            {
                await RunStepAsync(op, step);
            }
            catch (Exception error)
            {
                Failed++;
                Console.Error.WriteLine($"  step failed: {error.Message}");
                if (step.TryGetProperty("fatal", out var fatal) && fatal.GetBoolean()) throw;
            }
        }
    }

    private async Task RunStepAsync(string op, JsonElement step)
    {
        switch (op)
        {
            case "set":
                _variables[Name(step)] = Value(step);
                break;
            case "launch":
                Launch(step);
                break;
            case "attach":
                Attach(step);
                break;
            case "windows":
                ListWindows(step);
                break;
            case "close":
                CloseApp(step, force: false);
                break;
            case "quit":
                await QuitAsync(step);
                break;
            case "kill":
                CloseApp(step, force: true);
                break;
            case "wait":
                await Task.Delay(step.GetProperty("ms").GetInt32());
                break;
            case "waitFor":
                WaitFor(step);
                break;
            case "click":
                Invoke(step);
                break;
            case "setText":
                SetText(step);
                break;
            case "readText":
                _variables[Name(step)] = ReadText(step);
                break;
            case "readAll":
                _variables[Name(step)] = ReadAll(step);
                break;
            case "count":
                _variables[Name(step)] = Count(step).ToString(CultureInfo.InvariantCulture);
                break;
            case "exists":
                _variables[Name(step)] = Exists(step) ? "true" : "false";
                break;
            case "select":
                Select(step);
                break;
            case "toggle":
                Toggle(step);
                break;
            case "expand":
                Expand(step);
                break;
            case "focus":
                Focus(step);
                break;
            case "window":
                SetWindowState(step);
                break;
            case "keys":
                SendKeys(step);
                break;
            case "screenshot":
                Screenshot(step);
                break;
            case "http":
                await HttpAsync(step);
                break;
            case "control":
                await ControlAsync(step);
                break;
            case "assert":
                Assert(step);
                break;
            case "ledger":
                Ledger(step);
                break;
            case "log":
                Console.WriteLine("  " + Value(step));
                break;
            default:
                throw new InvalidOperationException("unknown op " + op);
        }
    }

    // ------------------------------------------------------------- app control

    private void Launch(JsonElement step)
    {
        var path = step.TryGetProperty("path", out var pathElement) ? Interpolate(pathElement.GetString()!) : _options.AppPath;
        if (string.IsNullOrEmpty(path)) throw new InvalidOperationException("no application path");
        var arguments = step.TryGetProperty("args", out var argsElement) ? Interpolate(argsElement.GetString()!) : string.Empty;
        var info = new ProcessStartInfo(path, arguments) { UseShellExecute = false };
        if (step.TryGetProperty("env", out var environment))
        {
            foreach (var property in environment.EnumerateObject()) info.Environment[property.Name] = Interpolate(property.Value.GetString() ?? string.Empty);
        }
        var process = Process.Start(info) ?? throw new InvalidOperationException("the application did not start");
        var key = step.TryGetProperty("name", out var nameElement) ? nameElement.GetString()! : "app";
        _processes[key] = process;
        _variables[key + ".pid"] = process.Id.ToString(CultureInfo.InvariantCulture);
        _window = null;
    }

    private void Attach(JsonElement step)
    {
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 30000;
        var name = step.TryGetProperty("name", out var nameElement) ? nameElement.GetString()! : "app";
        var process = _processes.GetValueOrDefault(name);
        var pid = step.TryGetProperty("pid", out var pidElement) ? int.Parse(Interpolate(pidElement.GetString()!), CultureInfo.InvariantCulture) : process?.Id ?? 0;
        if (pid == 0) throw new InvalidOperationException("no process to attach to");

        // An application may own more than one top-level window — the workspace and a floating
        // capture window, for example — so a step may name the window it wants by an automation
        // id it contains, by its title, or by its position among the process windows.
        var wantedId = step.TryGetProperty("automationId", out var idElement) ? Interpolate(idElement.GetString() ?? string.Empty) : null;
        var wantedTitle = step.TryGetProperty("title", out var titleElement) ? Interpolate(titleElement.GetString() ?? string.Empty) : null;
        var wantedIndex = step.TryGetProperty("index", out var indexElement) ? indexElement.GetInt32() : 0;

        var deadline = DateTime.UtcNow.AddMilliseconds(timeout);
        while (DateTime.UtcNow < deadline)
        {
            var condition = new PropertyCondition(AutomationElement.ProcessIdProperty, pid);
            var windows = AutomationElement.RootElement.FindAll(TreeScope.Children, condition);
            var candidate = SelectWindow(windows, wantedId, wantedTitle, wantedIndex);
            if (candidate is not null)
            {
                _window = candidate;
                _attachedPid = pid;
                return;
            }
            Thread.Sleep(200);
        }
        throw new TimeoutException($"no window for pid {pid} within {timeout} ms");
    }

    private static AutomationElement? SelectWindow(AutomationElementCollection windows, string? wantedId, string? wantedTitle, int wantedIndex)
    {
        if (windows.Count == 0) return null;

        if (wantedId is not null)
        {
            var idCondition = new PropertyCondition(AutomationElement.AutomationIdProperty, wantedId);
            foreach (AutomationElement window in windows)
            {
                try
                {
                    if (window.FindFirst(TreeScope.Descendants, idCondition) is not null) return window;
                }
                catch (ElementNotAvailableException)
                {
                    // The window closed while it was being inspected.
                }
            }
            return null;
        }

        if (wantedTitle is not null)
        {
            foreach (AutomationElement window in windows)
            {
                try
                {
                    if ((window.Current.Name ?? string.Empty).Contains(wantedTitle, StringComparison.Ordinal)) return window;
                }
                catch (ElementNotAvailableException)
                {
                    // The window closed while it was being inspected.
                }
            }
            return null;
        }

        if (wantedIndex < 0 || wantedIndex >= windows.Count) return null;

        // A process can own a top-level element that is not a window a person can act on. Prefer
        // one that offers the window pattern, so a state change and a close have something to act on.
        var ordered = new List<AutomationElement>();
        foreach (AutomationElement window in windows) ordered.Add(window);
        var withPattern = ordered.Where(window =>
        {
            try
            {
                return window.TryGetCurrentPattern(WindowPattern.Pattern, out _);
            }
            catch (ElementNotAvailableException)
            {
                return false;
            }
        }).ToList();
        if (withPattern.Count > wantedIndex) return withPattern[wantedIndex];
        return ordered[wantedIndex];
    }

    /// <summary>
    /// Records the process's top-level windows — title, automation id and size — so a scenario can
    /// show that a second native window keeps its own identity while the workspace stays open.
    /// </summary>
    private void ListWindows(JsonElement step)
    {
        var name = step.TryGetProperty("name", out var nameElement) ? nameElement.GetString()! : "app";
        var process = _processes.GetValueOrDefault(name);
        var pid = step.TryGetProperty("pid", out var pidElement)
            ? int.Parse(Interpolate(pidElement.GetString()!), CultureInfo.InvariantCulture)
            : process?.Id ?? 0;
        if (pid == 0 && _variables.TryGetValue(name + ".pid", out var recorded)) pid = int.Parse(recorded, CultureInfo.InvariantCulture);
        if (pid == 0) throw new InvalidOperationException("no process to list windows for");

        var condition = new PropertyCondition(AutomationElement.ProcessIdProperty, pid);
        var windows = AutomationElement.RootElement.FindAll(TreeScope.Children, condition);
        var parts = new List<string>();
        foreach (AutomationElement window in windows)
        {
            try
            {
                var rectangle = window.Current.BoundingRectangle;
                parts.Add($"{(window.Current.Name ?? "(untitled)")}#{(window.Current.AutomationId ?? "-")}[{rectangle.Width:0}x{rectangle.Height:0}]");
            }
            catch (ElementNotAvailableException)
            {
                // The window closed while it was being inspected.
            }
        }

        var joined = string.Join(" | ", parts);
        if (step.TryGetProperty("store", out var store)) _variables[store.GetString()!] = joined;
        Console.WriteLine("  windows: " + joined);
    }

    private void CloseApp(JsonElement step, bool force)
    {
        var name = step.TryGetProperty("name", out var nameElement) ? nameElement.GetString()! : "app";
        _processes.TryGetValue(name, out var process);

        // The application may have been started outside this runner, so a step may name the
        // process id directly. A forced close is the crash case: no graceful shutdown runs.
        if (process is null && step.TryGetProperty("pid", out var pidElement))
        {
            var pid = int.Parse(Interpolate(pidElement.GetString()!), CultureInfo.InvariantCulture);
            try
            {
                using var external = Process.GetProcessById(pid);
                if (force)
                {
                    external.Kill(entireProcessTree: true);
                    external.WaitForExit(15000);
                }
                else
                {
                    external.CloseMainWindow();
                    if (!external.WaitForExit(10000)) external.Kill(entireProcessTree: true);
                }
            }
            catch (ArgumentException)
            {
                // The process is already gone.
            }
            _window = null;
            return;
        }

        if (process is null) return;
        try
        {
            if (force)
            {
                process.Kill(entireProcessTree: true);
            }
            else
            {
                if (process.HasExited) return;
                process.CloseMainWindow();
                if (!process.WaitForExit(10000)) process.Kill(entireProcessTree: true);
            }
        }
        catch (InvalidOperationException)
        {
        }
        _window = null;
    }

    /// <summary>
    /// Asks the application to quit the way a user does — by closing its window — and waits for
    /// the process to go away. The application may have been started outside this runner, for
    /// example from the installed Start menu entry, so the process id is read from the step.
    /// </summary>
    private async Task QuitAsync(JsonElement step)
    {
        var name = step.TryGetProperty("name", out var nameElement) ? nameElement.GetString()! : "app";
        var pid = 0;
        if (step.TryGetProperty("pid", out var pidElement))
        {
            pid = int.Parse(Interpolate(pidElement.GetString()!), CultureInfo.InvariantCulture);
        }
        else if (_processes.TryGetValue(name, out var tracked))
        {
            pid = tracked.Id;
        }
        else if (_variables.TryGetValue(name + ".pid", out var recorded))
        {
            pid = int.Parse(recorded, CultureInfo.InvariantCulture);
        }

        if (pid == 0) throw new InvalidOperationException("no process to quit");

        var closed = false;
        if (_window is not null && _window.TryGetCurrentPattern(WindowPattern.Pattern, out var pattern))
        {
            try
            {
                ((WindowPattern)pattern).Close();
                closed = true;
            }
            catch (ElementNotAvailableException)
            {
                // The window went away on its own; fall through to the process check.
            }
        }

        if (!closed)
        {
            // The attached element may not be the window that owns the application, so ask the
            // process itself to close, and close any other window of the same process first.
            try
            {
                var condition = new PropertyCondition(AutomationElement.ProcessIdProperty, pid);
                foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children, condition))
                {
                    if (window.TryGetCurrentPattern(WindowPattern.Pattern, out var other))
                    {
                        ((WindowPattern)other).Close();
                        closed = true;
                    }
                }
            }
            catch (ElementNotAvailableException)
            {
                // The windows went away while they were being inspected.
            }
        }

        if (!closed && _processes.TryGetValue(name, out var process))
        {
            process.CloseMainWindow();
        }
        else if (!closed)
        {
            try
            {
                using var owned = Process.GetProcessById(pid);
                owned.CloseMainWindow();
            }
            catch (ArgumentException)
            {
                // The process already exited.
            }
        }

        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 20000;
        var deadline = DateTime.UtcNow.AddMilliseconds(timeout);
        while (DateTime.UtcNow < deadline)
        {
            if (!IsRunning(pid))
            {
                _window = null;
                return;
            }
            await Task.Delay(250);
        }

        throw new TimeoutException($"process {pid} did not exit within {timeout} ms");
    }

    private static bool IsRunning(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            return !process.HasExited;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }

    public void Shutdown()
    {
        foreach (var process in _processes.Values)
        {
            try
            {
                if (!process.HasExited) process.Kill(entireProcessTree: true);
            }
            catch (Exception)
            {
            }
        }
        _ledger?.Dispose();
        _http.Dispose();
    }

    // ------------------------------------------------------------- interaction

    private AutomationElement Root() => _window ?? throw new InvalidOperationException("no attached window");

    private AutomationElementCollection? FindAll(string automationId, int timeoutMs)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        var condition = new PropertyCondition(AutomationElement.AutomationIdProperty, automationId);
        while (true)
        {
            var elements = Search(Root(), condition);
            if (elements is { Count: > 0 }) return elements;

            // An application may replace the window a step was attached to: a revoked session
            // retires the workspace and opens its sign-in window instead. Observing must follow
            // the surface a person now sees, so a window that no longer exists hands the search
            // to the window that owns the wanted element.
            if (!AttachedWindowIsLive())
            {
                var adopted = AdoptWindowContaining(automationId);
                if (adopted is not null)
                {
                    elements = Search(adopted, condition);
                    if (elements is { Count: > 0 }) return elements;
                }
            }

            if (DateTime.UtcNow >= deadline) return null;
            Thread.Sleep(150);
        }
    }

    private static AutomationElementCollection? Search(AutomationElement root, Condition condition)
    {
        try
        {
            return root.FindAll(TreeScope.Descendants, condition);
        }
        catch (ElementNotAvailableException)
        {
            // The window closed while it was being inspected.
            return null;
        }
    }

    /// <summary>Whether the attached window is still one of its process's top-level windows.</summary>
    private bool AttachedWindowIsLive()
    {
        var root = _window;
        if (root is null) return false;
        try
        {
            var handle = root.Current.NativeWindowHandle;
            var pid = root.Current.ProcessId;
            var condition = new PropertyCondition(AutomationElement.ProcessIdProperty, pid);
            foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children, condition))
            {
                try
                {
                    if (window.Current.NativeWindowHandle == handle) return true;
                }
                catch (ElementNotAvailableException)
                {
                    // The window closed while it was being inspected.
                }
            }

            return false;
        }
        catch (ElementNotAvailableException)
        {
            return false;
        }
    }

    /// <summary>Re-attaches to another window of the same process that contains the wanted id.</summary>
    private AutomationElement? AdoptWindowContaining(string automationId)
    {
        var root = _window;
        if (root is null) return null;
        // The window this step was attached to may already be gone, so its process id is taken
        // from the attach that found it rather than from the element.
        var pid = _attachedPid;
        try
        {
            pid = root.Current.ProcessId;
        }
        catch (ElementNotAvailableException)
        {
            // The window closed; the recorded process id still names the application.
        }

        if (pid == 0) return null;
        try
        {
            var condition = new PropertyCondition(AutomationElement.ProcessIdProperty, pid);
            var idCondition = new PropertyCondition(AutomationElement.AutomationIdProperty, automationId);
            foreach (AutomationElement window in AutomationElement.RootElement.FindAll(TreeScope.Children, condition))
            {
                try
                {
                    if (window.FindFirst(TreeScope.Descendants, idCondition) is null) continue;
                    _window = window;
                    Console.WriteLine("  re-attached to the window that owns '" + automationId + "'");
                    return window;
                }
                catch (ElementNotAvailableException)
                {
                    // The window closed while it was being inspected.
                }
            }
        }
        catch (ElementNotAvailableException)
        {
            // The process is going away.
        }

        return null;
    }

    /// <summary>
    /// Locates one element by automation id. A list surface exposes the same id on every row,
    /// so a step may pick a row with "index" (zero based) or "last": true.
    /// </summary>
    private AutomationElement? Find(string automationId, int timeoutMs = 15000, int index = 0, bool last = false)
    {
        var elements = FindAll(automationId, timeoutMs);
        if (elements is null) return null;
        var position = last ? elements.Count - 1 : index;
        return position >= 0 && position < elements.Count ? elements[position] : null;
    }

    private AutomationElement Require(JsonElement step)
    {
        var id = Interpolate(step.GetProperty("automationId").GetString()!);
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 15000;
        var index = step.TryGetProperty("index", out var indexElement) ? indexElement.GetInt32() : 0;
        var last = step.TryGetProperty("last", out var lastElement) && lastElement.GetBoolean();
        return Find(id, timeout, index, last) ?? throw new InvalidOperationException($"element '{id}' was not found");
    }

    private void WaitFor(JsonElement step)
    {
        var id = Interpolate(step.GetProperty("automationId").GetString()!);
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 20000;
        if (Find(id, timeout) is null) throw new TimeoutException($"'{id}' did not appear within {timeout} ms");
    }

    private void Invoke(JsonElement step)
    {
        var element = Require(step);
        if (element.TryGetCurrentPattern(InvokePattern.Pattern, out var invoke))
        {
            ((InvokePattern)invoke).Invoke();
            return;
        }
        if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out var selection))
        {
            ((SelectionItemPattern)selection).Select();
            return;
        }
        if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out var expand))
        {
            ((ExpandCollapsePattern)expand).Expand();
            return;
        }
        throw new InvalidOperationException("element has no invokable pattern");
    }

    private void SetText(JsonElement step)
    {
        var element = Require(step);
        var text = Interpolate(step.GetProperty("text").GetString() ?? string.Empty);
        if (element.TryGetCurrentPattern(ValuePattern.Pattern, out var value))
        {
            ((ValuePattern)value).SetValue(text);
            return;
        }
        throw new InvalidOperationException("element does not accept a value");
    }

    private static string TextOf(AutomationElement element)
    {
        if (element.TryGetCurrentPattern(ValuePattern.Pattern, out var value)) return ((ValuePattern)value).Current.Value ?? string.Empty;
        if (element.TryGetCurrentPattern(TextPattern.Pattern, out var text)) return ((TextPattern)text).DocumentRange.GetText(-1);
        return element.Current.Name ?? string.Empty;
    }

    private string ReadText(JsonElement step) => TextOf(Require(step));

    /// <summary>Reads every matching element and joins the values with the step's separator.</summary>
    private string ReadAll(JsonElement step)
    {
        var id = Interpolate(step.GetProperty("automationId").GetString()!);
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 15000;
        var separator = step.TryGetProperty("separator", out var separatorElement) ? separatorElement.GetString() ?? "|" : "|";
        var elements = FindAll(id, timeout);
        if (elements is null) return string.Empty;
        var values = new List<string>();
        foreach (AutomationElement element in elements) values.Add(TextOf(element));
        return string.Join(separator, values);
    }

    private int Count(JsonElement step)
    {
        var id = Interpolate(step.GetProperty("automationId").GetString()!);
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 15000;
        return FindAll(id, timeout)?.Count ?? 0;
    }

    private bool Exists(JsonElement step)
    {
        var id = Interpolate(step.GetProperty("automationId").GetString()!);
        var timeout = step.TryGetProperty("timeoutMs", out var timeoutElement) ? timeoutElement.GetInt32() : 2000;
        return Find(id, timeout) is not null;
    }

    /// <summary>
    /// Walks up from an element to the nearest ancestor that exposes the pattern. A list row often
    /// carries its automation id on a child, while the selectable row is the container above it.
    /// </summary>
    private static AutomationElement? FindAncestorWith(AutomationElement element, AutomationPattern pattern)
    {
        var walker = TreeWalker.ControlViewWalker;
        var current = walker.GetParent(element);
        for (var depth = 0; depth < 8 && current is not null; depth++)
        {
            if (current.TryGetCurrentPattern(pattern, out _)) return current;
            current = walker.GetParent(current);
        }
        return null;
    }

    private void Select(JsonElement step)
    {
        var element = Require(step);
        if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out var selection))
        {
            ((SelectionItemPattern)selection).Select();
            return;
        }

        var row = FindAncestorWith(element, SelectionItemPattern.Pattern);
        if (row is not null)
        {
            ((SelectionItemPattern)row.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
            return;
        }

        Invoke(step);
    }

    private void Toggle(JsonElement step)
    {
        var element = Require(step);
        if (element.TryGetCurrentPattern(TogglePattern.Pattern, out var toggle))
        {
            var pattern = (TogglePattern)toggle;
            var desired = step.TryGetProperty("on", out var on) && on.GetBoolean();
            if ((pattern.Current.ToggleState == ToggleState.On) != desired) pattern.Toggle();
            return;
        }
        Invoke(step);
    }

    private void Expand(JsonElement step)
    {
        var element = Require(step);
        if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out var expand))
        {
            var pattern = (ExpandCollapsePattern)expand;
            var collapse = step.TryGetProperty("collapse", out var collapseElement) && collapseElement.GetBoolean();
            if (collapse) pattern.Collapse(); else pattern.Expand();
            return;
        }
        Invoke(step);
    }

    private void Focus(JsonElement step)
    {
        Require(step).SetFocus();
    }

    /// <summary>Puts the attached top-level window into a visual state, so a run is not layout dependent.</summary>
    private void SetWindowState(JsonElement step)
    {
        var state = step.TryGetProperty("state", out var stateElement) ? stateElement.GetString() : "maximize";
        var window = Root();
        if (!window.TryGetCurrentPattern(WindowPattern.Pattern, out var pattern))
        {
            throw new InvalidOperationException("the attached window has no window pattern");
        }

        var visualState = state switch
        {
            "maximize" => WindowVisualState.Maximized,
            "minimize" => WindowVisualState.Minimized,
            "normal" => WindowVisualState.Normal,
            _ => throw new InvalidOperationException("unknown window state " + state)
        };
        ((WindowPattern)pattern).SetWindowVisualState(visualState);
    }

    private void SendKeys(JsonElement step)
    {
        var keys = Interpolate(step.GetProperty("keys").GetString() ?? string.Empty);
        System.Windows.Forms.SendKeys.SendWait(keys);
    }

    private void Screenshot(JsonElement step)
    {
        var path = Interpolate(step.GetProperty("path").GetString()!);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        var bounds = System.Windows.Forms.Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        using var bitmap = new Bitmap(bounds.Width, bounds.Height);
        using (var graphics = Graphics.FromImage(bitmap)) graphics.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
        bitmap.Save(path, ImageFormat.Png);
    }

    // ------------------------------------------------------------------ http

    private async Task HttpAsync(JsonElement step)
    {
        var method = new HttpMethod(step.GetProperty("method").GetString() ?? "GET");
        var url = Interpolate(step.GetProperty("url").GetString()!);
        using var request = new HttpRequestMessage(method, url);
        if (step.TryGetProperty("headers", out var headers))
        {
            foreach (var header in headers.EnumerateObject()) request.Headers.TryAddWithoutValidation(header.Name, Interpolate(header.Value.GetString() ?? string.Empty));
        }
        // A body written as a JSON string is sent as written, so a scenario can interpolate a
        // number the service compares strictly; an object body keeps its own JSON types.
        if (step.TryGetProperty("body", out var body))
        {
            var payload = body.ValueKind == JsonValueKind.String ? body.GetString() ?? string.Empty : body.GetRawText();
            request.Content = new StringContent(Interpolate(payload), Encoding.UTF8, "application/json");
        }
        using var response = await _http.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        _variables["http.status"] = ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture);
        _variables["http.body"] = text;
        if (step.TryGetProperty("store", out var store))
        {
            var name = store.GetString()!;
            _variables[name] = text;
            var path = step.TryGetProperty("jsonPath", out var jsonPath) ? jsonPath.GetString() : null;
            if (path is not null) _variables[name] = ExtractJson(text, path);
        }
    }

    private async Task ControlAsync(JsonElement step)
    {
        var method = new HttpMethod(step.GetProperty("method").GetString() ?? "GET");
        var path = Interpolate(step.GetProperty("path").GetString()!);
        var origin = _controlOrigin ?? throw new InvalidOperationException("TORMIE_EVAL_CONTROL is not set");
        using var request = new HttpRequestMessage(method, origin + path);
        if (_controlToken is not null) request.Headers.TryAddWithoutValidation("X-Fixture-Token", _controlToken);
        if (step.TryGetProperty("body", out var body)) request.Content = new StringContent(Interpolate(body.GetRawText()), Encoding.UTF8, "application/json");
        using var response = await _http.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        _variables["control.status"] = ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture);
        _variables["control.body"] = text;
        if (step.TryGetProperty("store", out var store)) _variables[store.GetString()!] = text;
    }

    // ------------------------------------------------------------- assertions

    private void Assert(JsonElement step)
    {
        var kind = step.GetProperty("kind").GetString();
        var left = step.TryGetProperty("left", out var leftElement) ? Interpolate(leftElement.GetString() ?? string.Empty) : string.Empty;
        var right = step.TryGetProperty("right", out var rightElement) ? Interpolate(rightElement.GetString() ?? string.Empty) : string.Empty;
        var passed = kind switch
        {
            "equals" => string.Equals(left, right, StringComparison.Ordinal),
            "contains" => left.Contains(right, StringComparison.Ordinal),
            "notContains" => !left.Contains(right, StringComparison.Ordinal),
            "notEmpty" => !string.IsNullOrWhiteSpace(left),
            "empty" => string.IsNullOrWhiteSpace(left),
            "true" => string.Equals(left, "true", StringComparison.OrdinalIgnoreCase),
            "false" => string.Equals(left, "false", StringComparison.OrdinalIgnoreCase),
            "numericEquals" => decimal.Parse(left, CultureInfo.InvariantCulture) == decimal.Parse(right, CultureInfo.InvariantCulture),
            "greaterOrEqual" => decimal.Parse(left, CultureInfo.InvariantCulture) >= decimal.Parse(right, CultureInfo.InvariantCulture),
            "lessOrEqual" => decimal.Parse(left, CultureInfo.InvariantCulture) <= decimal.Parse(right, CultureInfo.InvariantCulture),
            _ => throw new InvalidOperationException("unknown assertion kind " + kind)
        };
        if (!passed)
        {
            Failed++;
            Console.Error.WriteLine($"  assertion failed ({kind}): '{left}' vs '{right}'");
        }
        if (step.TryGetProperty("store", out var store)) _variables[store.GetString()!] = passed ? "pass" : "fail";
    }

    private void Ledger(JsonElement step)
    {
        var row = new Dictionary<string, object?>();
        foreach (var property in step.EnumerateObject())
        {
            if (property.NameEquals("op")) continue;
            // A value that was never read stays an unresolved placeholder; recording it as null
            // keeps a failed step from looking like an observation.
            row[property.Name] = property.Value.ValueKind == JsonValueKind.String
                ? InterpolateOrNull(property.Value.GetString()!)
                : property.Value.Clone();
        }
        row["run_id"] = _options.RunId;
        row["configuration"] = _options.Configuration;
        row["app_commit"] = _options.AppCommit;
        row["service_commit"] = _options.ServiceCommit;
        row["package_sha256"] = _options.PackageSha256;
        row["recorded_at"] = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
        _ledger!.WriteLine(JsonSerializer.Serialize(row));
    }

    // ---------------------------------------------------------------- helpers

    private static string Name(JsonElement step) => step.GetProperty("name").GetString()!;

    private string Value(JsonElement step) =>
        step.TryGetProperty("value", out var value) ? Interpolate(value.GetString() ?? string.Empty) : string.Empty;

    private string? InterpolateOrNull(string input)
    {
        var value = Interpolate(input);
        return Regex.IsMatch(value, @"\$\{[A-Za-z0-9_.]+\}") ? null : value;
    }

    private string Interpolate(string input) =>
        Regex.Replace(input, @"\$\{([A-Za-z0-9_.]+)\}", match => _variables.TryGetValue(match.Groups[1].Value, out var value) ? value : match.Value);

    private static string ExtractJson(string json, string path)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var element = document.RootElement;
            foreach (var segment in path.Split('.', StringSplitOptions.RemoveEmptyEntries))
            {
                if (int.TryParse(segment, NumberStyles.Integer, CultureInfo.InvariantCulture, out var index))
                {
                    element = element.EnumerateArray().ElementAt(index);
                }
                else
                {
                    element = element.GetProperty(segment);
                }
            }
            return element.ValueKind == JsonValueKind.String ? element.GetString() ?? string.Empty : element.GetRawText();
        }
        catch (Exception error)
        {
            return "error:" + error.Message;
        }
    }
}
