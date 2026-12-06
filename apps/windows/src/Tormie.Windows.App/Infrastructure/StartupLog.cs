namespace Tormie.Windows.App.Infrastructure;

/// <summary>Development diagnostic log used while the Windows client is being wired up.</summary>
public static class StartupLog
{
    private static readonly string Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "tormie-ui-startup.log");

    public static void Write(string message)
    {
        try
        {
            System.IO.File.AppendAllText(Path, DateTimeOffset.Now.ToString("O") + " " + message + System.Environment.NewLine);
        }
        catch (Exception)
        {
            // Diagnostics must never break startup.
        }
    }
}
