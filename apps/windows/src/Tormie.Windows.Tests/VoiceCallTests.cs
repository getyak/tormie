using System.Text.Json;
using Tormie.Windows.Core.Workspace;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class VoiceCallTests
{
    [Theory]
    [InlineData(true, "low")]
    [InlineData(false, "medium")]
    public void ExplicitCallCarriesNoAuthOrHistory(bool wait, string patience)
    {
        using var doc = JsonDocument.Parse(VoiceCall.Start(new("thread", "marin", wait, false, false)));
        var start = doc.RootElement;
        Assert.Equal("start", start.GetProperty("type").GetString());
        Assert.Equal("openai-live-v1", start.GetProperty("disclosure").GetString());
        Assert.Equal("thread", start.GetProperty("conversation_id").GetString());
        Assert.Equal(patience, start.GetProperty("patience").GetString());
        Assert.False(start.GetProperty("keep").GetBoolean());
        Assert.False(start.GetProperty("recent").GetBoolean());
        Assert.Equal(7, start.EnumerateObject().Count());
    }

    [Fact]
    public void ProviderDetailsStayPrivate()
    {
        Assert.DoesNotContain("synthetic private", VoiceCall.Describe("synthetic private"));
        Assert.Contains("Privacy", VoiceCall.Describe("voice_consent_required"));
    }
}
