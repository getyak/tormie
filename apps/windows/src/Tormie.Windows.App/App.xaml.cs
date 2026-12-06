using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Tormie.Windows.App.Composition;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.Views;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App;

public partial class App : Application
{
    private Window? _window;
    private IWorkspaceController? _controller;
    private DispatcherQueue? _dispatcher;
    private bool _showingSignIn;

    public App()
    {
        InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        _dispatcher = DispatcherQueue.GetForCurrentThread();
        _ = StartAsync();
    }

    private async Task StartAsync()
    {
        try
        {
            IWorkspaceController controller;
            try
            {
                controller = AppServices.CreateController();
            }
            catch (Exception ex)
            {
                ShowFatal(ex.Message);
                return;
            }

            AppServices.SetController(controller);
            _controller = controller;

            // A revoked session has to retire the visible workspace rather than leave it on
            // screen with credentials that no longer work, so the application watches the
            // account state for the whole run.
            controller.StateChanged += (_, state) =>
            {
                if (state.SignedIn || _showingSignIn) return;
                _dispatcher?.TryEnqueue(ReturnToSignIn);
            };

            try
            {
                await controller.StartAsync();
            }
            catch (Exception)
            {
                // The controller surfaces start failures through WorkspaceState.LastError.
            }

            if (!controller.State.SignedIn)
            {
                ShowSignIn(controller);
                return;
            }

            ShowWorkspace(controller);
        }
        catch (Exception ex)
        {
            StartupLog.Write("startup failed: " + ex);
            ShowFatal(ex.Message);
        }
    }

    private void ShowSignIn(IWorkspaceController controller)
    {
        _showingSignIn = true;
        var signIn = new SignInWindow(controller);
        signIn.Completed += (_, _) =>
        {
            _showingSignIn = false;
            // The main window opens before the sign-in window closes so the app never runs
            // without a window.
            ShowWorkspace(controller);
            signIn.Close();
        };

        _window = signIn;
        signIn.Activate();
    }

    private void ShowWorkspace(IWorkspaceController controller)
    {
        var workspace = new MainWindow(controller);
        _window = workspace;
        workspace.Activate();
    }

    private void ReturnToSignIn()
    {
        // Only an open workspace is retired; startup and sign-in publish the same signed-out
        // state before any workspace exists.
        if (_showingSignIn || _controller is null || _window is not MainWindow workspace) return;

        ShowSignIn(_controller);
        workspace.Close();
    }

    private static void ShowFatal(string message)
    {
        StartupLog.Write("fatal: " + message);
        var window = new FatalWindow(message);
        window.Activate();
    }
}
