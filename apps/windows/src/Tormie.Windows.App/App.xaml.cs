using Microsoft.UI.Xaml;
using Tormie.Windows.App.Composition;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.App.Views;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App;

public partial class App : Application
{
    private Window? _window;

    public App()
    {
        InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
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
                var signIn = new SignInWindow(controller);
                signIn.Completed += (_, _) =>
                {
                    // The main window opens before the sign-in window closes so the app never
                    // runs without a window.
                    _window = new MainWindow(controller);
                    _window.Activate();
                    signIn.Close();
                };

                signIn.Activate();
                return;
            }

            _window = new MainWindow(controller);
            _window.Activate();
        }
        catch (Exception ex)
        {
            StartupLog.Write("startup failed: " + ex);
            ShowFatal(ex.Message);
        }
    }

    private static void ShowFatal(string message)
    {
        StartupLog.Write("fatal: " + message);
        var window = new FatalWindow(message);
        window.Activate();
    }
}
