using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using NAudio.Wave;
using Tormie.Windows.Core.Contracts;
using Tormie.Windows.Core.Workspace;

namespace Tormie.Windows.App.Views;

internal static class VoiceCaptureDialog
{
    public static async Task<StagedAsset?> RecordAsync(FrameworkElement root, IWorkspaceController controller)
    {
        var owner = controller.State;
        bool Current() => owner.SignedIn && controller.State.SignedIn && owner.User?.Id == controller.State.User?.Id
            && owner.Origin == controller.State.Origin && root.IsLoaded;
        var choice = new ContentDialog
        {
            XamlRoot = root.XamlRoot, Title = "Record a voice note",
            Content = "Live text sends microphone audio to Doubao through your workspace. If the connection drops, you can request transcription when saving. Audio only keeps speech recognition off.",
            PrimaryButtonText = "Record with live text", SecondaryButtonText = "Audio only",
            IsPrimaryButtonEnabled = controller is IVoiceWorkspace, CloseButtonText = "Cancel"
        };
        var mode = await choice.ShowAsync();
        if (!Current() || mode == ContentDialogResult.None) return null;
        var live = mode == ContentDialogResult.Primary;
        var words = new TextBlock { TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };
        var view = new ScrollViewer { MaxHeight = 260, Content = words };
        var prompt = new ContentDialog
        {
            XamlRoot = root.XamlRoot, Title = "Recording", Content = view,
            PrimaryButtonText = "Stop", CloseButtonText = "Discard"
        };
        var started = false;
        using var connect = new CancellationTokenSource(TimeSpan.FromSeconds(7));
        var preview = new Progress<string>(value =>
        {
            if (!started || !Current()) return;
            words.Text = value;
            view.ChangeView(null, view.ScrollableHeight, null, true);
        });
        using var stream = live ? await ((IVoiceWorkspace)controller).OpenVoiceAsync(preview, connect.Token) : null;
        if (!Current()) return null;

        var path = Path.Combine(Path.GetTempPath(), "tormie-" + Guid.NewGuid().ToString("N") + ".wav");
        var ended = new TaskCompletionSource<Exception?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var interrupted = false;
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
        var clock = new System.Diagnostics.Stopwatch();
        using var mic = new WaveInEvent { WaveFormat = new WaveFormat(16000, 16, 1), BufferMilliseconds = 200 };
        timer.Tick += (_, _) =>
        {
            if (!Current()) prompt.Hide();
            else if (ended.Task.IsCompleted)
            {
                // Hiding the dialog after a device interruption is not an explicit discard.
                interrupted = true;
                prompt.Hide();
            }
            else prompt.Title = "Recording  " + clock.Elapsed.ToString(@"mm\:ss");
        };
        try
        {
            ContentDialogResult result;
            using (var file = new WaveFileWriter(path, mic.WaveFormat))
            {
                mic.DataAvailable += (_, e) =>
                {
                    try
                    {
                        file.Write(e.Buffer, 0, e.BytesRecorded);
                        stream?.Append(e.Buffer, e.BytesRecorded);
                    }
                    catch (IOException) { mic.StopRecording(); }
                };
                mic.RecordingStopped += (_, e) => ended.TrySetResult(e.Exception);
                mic.StartRecording();
                started = true;
                clock.Start();
                timer.Start();
                try { result = await prompt.ShowAsync(); }
                finally
                {
                    timer.Stop();
                    started = false;
                    if (!ended.Task.IsCompleted) mic.StopRecording();
                    if (await ended.Task != null) interrupted = true;
                }
            }
            if (!Current() || (!interrupted && result != ContentDialogResult.Primary) || new FileInfo(path).Length <= 44) return null;
            if (interrupted)
            {
                var recovery = new ContentDialog
                {
                    XamlRoot = root.XamlRoot, Title = "Recording interrupted",
                    Content = "The microphone stopped early. Keep the audio recorded so far?",
                    PrimaryButtonText = "Keep audio", CloseButtonText = "Discard"
                };
                if (await recovery.ShowAsync() != ContentDialogResult.Primary || !Current()) return null;
            }
            // Close the original first. Do not wait for the provider before copying it into the account store.
            var final = interrupted ? null : stream?.FinishAsync();
            var asset = await controller.StageAssetAsync(path, "voice-note.wav", "audio/wav");
            var text = final is null ? null : await final;
            if (!Current()) return null;
            var fallback = false;
            if (live && text == null && controller.State.Capabilities.Has("voice_jobs"))
            {
                var retry = new ContentDialog
                {
                    XamlRoot = root.XamlRoot, Title = "Audio saved on this device",
                    Content = "Live text did not finish. Transcribe the recording after saving the note?",
                    PrimaryButtonText = "Transcribe on save", CloseButtonText = "Keep audio only"
                };
                fallback = await retry.ShowAsync() == ContentDialogResult.Primary;
            }
            return Current() ? asset with { Voice = new VoiceDraft(text, fallback) } : null;
        }
        finally { File.Delete(path); }
    }
}
