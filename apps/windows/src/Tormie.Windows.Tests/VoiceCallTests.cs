using System.Text.Json;
using Tormie.Windows.Core.Transport;
using Tormie.Windows.Core.Workspace;
using Xunit;

namespace Tormie.Windows.Tests;

public sealed class VoiceCallTests
{
    [Fact]
    public void SeeduplexRequiresSeparateConsentAndNoHistory()
    {
        var options = new CallSettings("thread", "vv", true, false, false, true);
        using var doc = JsonDocument.Parse(VoiceCall.Start(options));
        var start = doc.RootElement;
        Assert.Equal("volcengine-seeduplex-v1", start.Str("disclosure"));
        Assert.Equal("doubao-seeduplex-3.0", start.Str("model"));
        Assert.Equal("vv", start.Str("voice"));
        Assert.False(start.GetProperty("recent").GetBoolean());
        Assert.Throws<System.IO.InvalidDataException>(() => VoiceCall.Start(options with { Recent = true }));
    }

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

    [Theory]
    [InlineData("daily", "tormie", false, null, true)]
    [InlineData("topic", "tormie", false, null, true)]
    [InlineData("card", "tormie", false, null, true)]
    [InlineData("daily", "another", false, null, false)]
    [InlineData("topic", "tormie", true, null, false)]
    [InlineData("card", "tormie", false, "2026-01-01", false)]
    [InlineData("legacy", "tormie", false, null, false)]
    public void OnlyEligibleCurrentThreadsOfferCalls(string kind, string agent, bool research, string? archived, bool eligible)
    {
        var json = JsonSerializer.SerializeToElement(new { conversation = new {
            id = "thread", agent_id = agent, kind, archived_at = archived, is_note_research = research
        } });
        Assert.Equal(eligible, TormieApiClient.SupportsCall(json, "thread"));
        Assert.False(TormieApiClient.SupportsCall(json, "different"));
        Assert.False(TormieApiClient.SupportsCall(default, "thread"));
    }

    [Theory]
    [InlineData("call_unavailable")]
    [InlineData("call_disconnected")]
    public void OnlyAnInterruptedOptInCallNeedsAMissingReceiptWarning(string reason)
    {
        var notice = VoiceCall.Describe("call_unsaved");
        Assert.DoesNotContain(notice, VoiceCall.Describe(reason));
        Assert.DoesNotContain(notice, VoiceCall.DescribeEnd(reason, false, false));
        Assert.Equal(VoiceCall.Describe(reason) + " " + notice, VoiceCall.DescribeEnd(reason, true, false));
        Assert.DoesNotContain(notice, VoiceCall.DescribeEnd("ended", true, false));
        Assert.Equal(notice, VoiceCall.DescribeEnd("call_unsaved", true, false));
        Assert.Contains("captions saved", VoiceCall.DescribeEnd("ended", true, true));
    }

    [Fact]
    public void ProviderDetailsStayPrivate()
    {
        Assert.DoesNotContain("synthetic private", VoiceCall.Describe("synthetic private"));
        Assert.Equal("The service can’t access this voice model.", VoiceCall.Describe("call_model_access"));
        Assert.Equal("This voice model has run out of call credits.", VoiceCall.Describe("call_model_quota"));
        Assert.Equal("Voice calls are temporarily unavailable. Try again later.", VoiceCall.Describe("call_unavailable"));
        Assert.Contains("connection", VoiceCall.Describe("call_disconnected"));
        Assert.Contains("Privacy", VoiceCall.Describe("voice_consent_required"));
    }
}
