using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Storage;
using Tormie.Windows.Core.Transport;
using Tormie.Windows.Core.Workspace;
using Xunit;
using Xunit.Abstractions;

namespace Tormie.Windows.Tests;

/// <summary>
/// W-N042..W-N049 measurement support: the durable offline save boundary is
/// measured on this host with the real SQLite store and the real controller.
/// </summary>
public sealed class DurabilityBenchmark
{
    private readonly ITestOutputHelper _output;

    public DurabilityBenchmark(ITestOutputHelper output) => _output = output;

    [Fact]
    public async Task Offline_save_to_durable_disk_p95_is_reported()
    {
        var directory = new TempDirectory();
        using (directory)
        {
            var api = new FakeApiClient();
            var fileSystem = new WorkspaceFileSystem(Path.Combine(directory.Path, "workspaces"));
            var controller = new WorkspaceController(
                new FakeApiClientFactory(api),
                new InMemoryVault(),
                new FileSessionStore(Path.Combine(directory.Path, "session.json")),
                new SqliteLocalStoreFactory(fileSystem),
                fileSystem,
                new SystemClock(),
                new DelegateLogSink((_, _) => { }));
            controller.SetSyncInterval(TimeSpan.FromHours(1));

            await using (controller)
            {
                var outcome = await controller.SignInAsync("http://127.0.0.1:4173", "a@example.test", "correct-password");
                Assert.True(outcome.Success, outcome.Message);
                api.Reachable = false;

                // Warm up the store, then measure the boundary the UI shows as "saved locally".
                for (var warm = 0; warm < 3; warm++)
                {
                    await controller.CommitNoteAsync(new Draft("note:warm" + warm, DraftKind.Note, "warm up", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>()));
                }

                var samples = new List<double>();
                for (var index = 0; index < 40; index++)
                {
                    var draft = new Draft("note:" + index, DraftKind.Note, "measured original " + index + " 中文", Array.Empty<StagedAsset>(), null, null, DateTimeOffset.UtcNow, Array.Empty<MessageSource>());
                    var started = Stopwatch.GetTimestamp();
                    var result = await controller.CommitNoteAsync(draft);
                    var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
                    Assert.Equal(SaveStage.PendingSync, result.Stage);
                    samples.Add(elapsed);
                }

                samples.Sort();
                var median = samples[samples.Count / 2];
                var p95 = samples[(int)Math.Ceiling(samples.Count * 0.95) - 1];
                _output.WriteLine($"offline durable save: n={samples.Count} median={median:F1}ms p95={p95:F1}ms max={samples[^1]:F1}ms");
                Assert.True(p95 < 2000, $"p95 {p95:F1} ms is far above the acceptance line");
            }
        }
    }
}
