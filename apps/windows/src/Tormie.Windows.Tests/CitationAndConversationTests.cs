using System;
using System.Linq;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Xunit;

namespace Tormie.Windows.Tests;

/// <summary>
/// The service validates a citation quote against the cited version, and it
/// requires a bounded Idempotency-Key on every write. These tests pin the client
/// side of both rules.
/// </summary>
public sealed class CitationAndConversationTests
{
    private const string Original = "   \n\n\t中文笔记 é e\u0301 😀\n第二行 trailing spaces   ";

    [Fact]
    public void Excerpt_is_a_verbatim_prefix_of_the_cited_text()
    {
        var excerpt = SourceQuote.Excerpt(Original);

        Assert.NotNull(excerpt);
        Assert.Equal(Original, excerpt);
        Assert.Contains(excerpt!, Original, StringComparison.Ordinal);
    }

    [Fact]
    public void Excerpt_never_splits_a_surrogate_pair()
    {
        var text = "ab😀cd";

        // The emoji is one code point but two UTF-16 units; the excerpt counts code
        // points and never returns a dangling surrogate.
        Assert.Equal("ab", SourceQuote.Excerpt(text, 2));
        Assert.Equal("ab😀", SourceQuote.Excerpt(text, 3));
        Assert.Equal("ab😀cd", SourceQuote.Excerpt(text, 99));
    }

    [Fact]
    public void Excerpt_of_nothing_is_null_so_the_service_quotes_the_version_itself()
    {
        Assert.Null(SourceQuote.Excerpt(null));
        Assert.Null(SourceQuote.Excerpt(string.Empty));
    }

    [Fact]
    public void Label_is_flattened_for_display_and_is_not_the_payload()
    {
        var label = SourceQuote.Label(Original, 40);

        Assert.DoesNotContain("\n", label, StringComparison.Ordinal);
        Assert.DoesNotContain("\t", label, StringComparison.Ordinal);
        // The flattened label is not a substring of the original, which is exactly
        // why it must never be sent as the citation quote.
        Assert.DoesNotContain(label, Original, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_quote_for_a_delivered_version_is_sent_verbatim()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var commit = await controller.CommitNoteAsync(new Draft(
                "note:new", DraftKind.Note, Original, Array.Empty<StagedAsset>(), null, null,
                DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
            Assert.NotNull(commit.RecordId);

            var quote = SourceQuote.Excerpt(Original);
            controller.StageReference(new MessageSource(commit.RecordId!, 1, quote, "original_text"));
            await controller.SendChatAsync("conversation-1", "请引用这条原文", controller.StagedReferences.ToArray(), messageOnly: false);

            var sent = Assert.Single(api.SentMessages);
            var source = Assert.Single(sent.Sources);
            Assert.Equal(quote, source.Quote);
            Assert.Equal("original_text", source.Coordinate);
        }
    }

    [Fact]
    public async Task A_quote_is_dropped_while_the_cited_record_has_an_undelivered_operation()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            var commit = await controller.CommitNoteAsync(new Draft(
                "note:new", DraftKind.Note, Original, Array.Empty<StagedAsset>(), null, null,
                DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
            var recordId = commit.RecordId!;

            // An undelivered local edit means the local text is not the cited version.
            api.Reachable = false;
            await controller.UpdateNoteAsync(recordId, Original + "\n未送达的修改", 1, null, null);

            controller.StageReference(new MessageSource(recordId, 1, SourceQuote.Excerpt(Original), "original_text"));
            await controller.SendChatAsync("conversation-1", "请引用这条原文", controller.StagedReferences.ToArray(), messageOnly: false);

            api.Reachable = true;
            await controller.SyncNowAsync();

            var sent = api.SentMessages[^1];
            var source = Assert.Single(sent.Sources);
            Assert.Equal(recordId, source.RecordId);
            Assert.Equal(1, source.Version);
            Assert.Null(source.Quote);
        }
    }

    [Fact]
    public async Task Creating_a_conversation_carries_a_stable_idempotency_key()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");

            var outcome = await controller.CreateConversationAsync(null);

            Assert.False(outcome.Queued);
            Assert.NotNull(outcome.Conversation);
            var key = Assert.Single(api.ConversationKeys);
            Assert.StartsWith("conversation.create:", key, StringComparison.Ordinal);
            Assert.Equal(key, outcome.Operation.StableKey);
        }
    }

    [Fact]
    public async Task An_offline_conversation_create_queues_and_delivers_once()
    {
        var (controller, api, _, directory) = ControllerFactory.Create();
        await using (controller)
        using (directory)
        {
            await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
            api.Reachable = false;

            var queued = await controller.CreateConversationAsync("Reading thread");

            Assert.True(queued.Queued);
            Assert.Null(queued.Conversation);
            Assert.Equal(0, api.ConversationCalls);

            api.Reachable = true;
            await controller.SyncNowAsync();

            Assert.Equal(1, api.ConversationCalls);
            var outbox = await controller.LoadOutboxAsync();
            Assert.Equal(0, outbox.Pending);
        }
    }
}
