using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;
using Windows.Graphics;
using Windows.System;
using WinRT.Interop;

namespace Tormie.Windows.App.Views;

public sealed partial class MainWindow : Window
{
    public InterfaceCopy Copy { get; } = new();
    private readonly IWorkspaceController _controller;
    private readonly MainViewModel _viewModel;
    private readonly LocalSettings _settings = new();
    private readonly Dictionary<string, Page> _pages = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DependencyObject?> _focusMemory = new(StringComparer.Ordinal);

    private AppWindow? _appWindow;
    private string _currentKey = "notes";
    private QuickCaptureWindow? _quickCapture;
    private bool _signingOut;

    public MainWindow(IWorkspaceController controller)
    {
        InitializeComponent();

        _controller = controller;
        _viewModel = new MainViewModel(controller);
        RootGrid.DataContext = _viewModel;

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(WorkspaceTitleBar);
        ApplyWindowPlacement();
        RegisterShortcuts();

        Nav.SelectedItem = NotesItem;
        ShowPage("notes");

        // Finish the local draft before user-initiated shutdown. A failed draft
        // write leaves the editor open. Sign-out already retired this workspace.
        AppWindow.Closing += (_, args) =>
        {
            if (_quickCapture is not { } capture || !_controller.State.SignedIn) return;
            args.Cancel = true;
            DispatcherQueue.TryEnqueue(async () =>
            {
                if (_quickCapture != capture) return;
                await capture.KeepAndCloseAsync();
                if (_quickCapture is null && _controller.State.SignedIn) Close();
            });
        };

        // A floating capture window belongs to this workspace, so it closes with it.
        Closed += (_, _) =>
        {
            var capture = _quickCapture;
            _quickCapture = null;
            capture?.Close();
        };
    }

    private void ApplyWindowPlacement()
    {
        var hwnd = WindowNative.GetWindowHandle(this);
        var windowId = Win32Interop.GetWindowIdFromWindow(hwnd);
        _appWindow = AppWindow.GetFromWindowId(windowId);

        var placement = _settings.GetWindowPlacement();
        if (placement is not null)
        {
            var (left, top, width, height) = placement.Value;
            var display = DisplayArea.GetFromPoint(new PointInt32(left + width / 2, top + height / 2), DisplayAreaFallback.Nearest);
            var work = display.WorkArea;

            var w = Math.Clamp(width, Math.Min(480, work.Width), work.Width);
            var h = Math.Clamp(height, Math.Min(420, work.Height), work.Height);
            var x = Math.Clamp(left, work.X, Math.Max(work.X, work.X + work.Width - w));
            var y = Math.Clamp(top, work.Y, Math.Max(work.Y, work.Y + work.Height - h));

            _appWindow.Resize(new SizeInt32(w, h));
            _appWindow.Move(new PointInt32(x, y));
        }
        else
        {
            WindowSizer.SetSizeInDips(this, 1240, 820);
        }

        Closed += (_, _) => PersistPlacement();
    }

    private void PersistPlacement()
    {
        if (_appWindow is null)
        {
            return;
        }

        var size = _appWindow.Size;
        var position = _appWindow.Position;
        _settings.SetWindowPlacement(position.X, position.Y, size.Width, size.Height);
    }

    private void RegisterShortcuts()
    {
        AddShortcut(VirtualKey.N, VirtualKeyModifiers.Control, () => CurrentTarget()?.CreateNew());
        AddShortcut(VirtualKey.S, VirtualKeyModifiers.Control, () => CurrentTarget()?.Save());
        AddShortcut(VirtualKey.K, VirtualKeyModifiers.Control, OpenQuickCapture);
        AddShortcut(VirtualKey.F, VirtualKeyModifiers.Control, FocusNotesSearch);
        AddShortcut(VirtualKey.F5, VirtualKeyModifiers.None, () => _viewModel.SyncCommand.Execute(null));
        AddShortcut(VirtualKey.Escape, VirtualKeyModifiers.None, () => Dismiss());
    }

    private void AddShortcut(VirtualKey key, VirtualKeyModifiers modifiers, Action action)
    {
        var accelerator = new KeyboardAccelerator { Key = key, Modifiers = modifiers };
        accelerator.Invoked += (_, args) =>
        {
            action();
            args.Handled = key != VirtualKey.Escape;
        };
        RootGrid.KeyboardAccelerators.Add(accelerator);
    }

    private void FocusNotesSearch()
    {
        Nav.SelectedItem = NotesItem;
        if (PageHost.Content is NotesPage notes)
        {
            notes.FocusSearch();
        }
    }

    private IWorkspacePage? CurrentTarget() => PageHost.Content as IWorkspacePage;

    private void Dismiss()
    {
        if (_quickCapture is not null)
        {
            _ = _quickCapture.KeepAndCloseAsync();
            return;
        }

        CurrentTarget()?.Dismiss();
    }

    private async Task SignOutAsync()
    {
        if (_signingOut) return;
        _signingOut = true;
        var workspace = _controller.State;
        try
        {
            if (_quickCapture is { } capture)
            {
                await capture.KeepAndCloseAsync();
                if (_quickCapture is not null)
                {
                    _quickCapture.Activate();
                    throw new InvalidOperationException("Finish saving your Quick capture draft before signing out.");
                }
            }

            var current = _controller.State;
            if (current.SignedIn && current.Origin == workspace.Origin && current.User?.Id == workspace.User?.Id)
                await _controller.SignOutAsync();
        }
        finally
        {
            _signingOut = false;
        }
    }

    private void OpenQuickCapture()
    {
        if (_signingOut || !_controller.State.SignedIn) return;
        if (_quickCapture is not null)
        {
            _quickCapture.Activate();
            return;
        }

        _quickCapture = new QuickCaptureWindow(_controller);
        _quickCapture.Closed += (_, _) => _quickCapture = null;
        _quickCapture.Activate();
    }

    private void OnPaneToggleRequested(TitleBar sender, object args) => Nav.IsPaneOpen = !Nav.IsPaneOpen;

    private void OnNavSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItem is not NavigationViewItem item || item.Tag is not string key)
        {
            return;
        }

        ShowPage(key);
    }

    private void ShowPage(string key)
    {
        if (_currentKey == key && PageHost.Content is Page)
        {
            RestoreFocus(key);
            return;
        }

        try
        {
            var focused = FocusManager.GetFocusedElement();
            _focusMemory[_currentKey] = focused as DependencyObject;
        }
        catch (Exception)
        {
            // Focus memory is a convenience.
        }

        _currentKey = key;
        PageHost.Content = GetPage(key);
        RestoreFocus(key);
    }

    private void RestoreFocus(string key)
    {
        if (!_focusMemory.TryGetValue(key, out var element) || element is null)
        {
            return;
        }

        if (element is Control control && control.IsLoaded)
        {
            try
            {
                control.Focus(FocusState.Programmatic);
            }
            catch (Exception)
            {
                // The element may have been removed while the pane was hidden.
            }
        }
    }

    private Page GetPage(string key)
    {
        if (_pages.TryGetValue(key, out var existing))
        {
            return existing;
        }

        Page page = key switch
        {
            "places" => new PlacesPage(_controller, OpenNoteFromPlaceAsync),
            "chat" => new ChatPage(_controller),
            "spaces" => new SpacesPage(_controller),
            "settings" => new SettingsPage(_controller, SignOutAsync),
            _ => new NotesPage(_controller, WindowNative.GetWindowHandle(this)),
        };

        if (page is NotesPage notes)
        {
            notes.RequestNavigateToChat += (_, _) =>
            {
                Nav.SelectedItem = ChatItem;
                if (PageHost.Content is ChatPage chat)
                {
                    chat.AcceptStagedReferences();
                }
            };
            notes.RequestQuickCapture += (_, _) => OpenQuickCapture();
        }

        _pages[key] = page;
        return page;
    }

    private async Task OpenNoteFromPlaceAsync(string recordId)
    {
        Nav.SelectedItem = NotesItem;
        ShowPage("notes");
        if (PageHost.Content is NotesPage notes)
        {
            await notes.OpenFromPlacesAsync(recordId);
        }
    }
}
