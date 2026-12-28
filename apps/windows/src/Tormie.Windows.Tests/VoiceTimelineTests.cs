using Tormie.Windows.App.ViewModels;
using Xunit;

namespace Tormie.Windows.Tests;

public class VoiceTimelineTests
{
    [Theory]
    [InlineData(-5, "0:00")]
    [InlineData(17.54, "0:17")]
    [InlineData(3601, "60:01")]
    public void Clock_tracks_original_seconds(double seconds, string display) =>
        Assert.Equal(display, VoiceTimeline.Clock(TimeSpan.FromSeconds(seconds)));

    [Fact]
    public void Seeking_clamps_to_original_duration_without_scaling_by_playback_speed()
    {
        var length = TimeSpan.FromSeconds(43);
        Assert.Equal(TimeSpan.Zero, VoiceTimeline.Seek(-2, length));
        Assert.Equal(TimeSpan.FromSeconds(22.54), VoiceTimeline.Seek(17.54 + 5, length));
        Assert.Equal(length, VoiceTimeline.Seek(55, length));
        Assert.Contains(1.25, VoiceTimeline.Speeds);
    }
}
