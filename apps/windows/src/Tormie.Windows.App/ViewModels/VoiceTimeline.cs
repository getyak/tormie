using System.Globalization;

namespace Tormie.Windows.App.ViewModels;

internal static class VoiceTimeline
{
    public static readonly double[] Speeds = [1, 1.25, 1.5, 2, 0.75];

    public static string Clock(TimeSpan time)
    {
        long seconds = Math.Max(0, time.Ticks / TimeSpan.TicksPerSecond);
        return FormattableString.Invariant($"{seconds / 60}:{seconds % 60:00}");
    }

    public static string Speed(double rate) => rate.ToString("0.##", CultureInfo.CurrentCulture) + "×";

    public static TimeSpan Seek(double seconds, TimeSpan duration) =>
        TimeSpan.FromSeconds(Math.Clamp(seconds, 0, duration.TotalSeconds));
}
