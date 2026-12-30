using System.Diagnostics;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using NAudio.Wave;
using Tormie.Windows.Core.Workspace;
using Windows.ApplicationModel.DataTransfer;

namespace Tormie.Windows.App.Views;

internal static class VoiceCallDialog
{
    public static async Task<bool> ShowAsync(FrameworkElement root, ICallWorkspace workspace,
        string conversation, Func<bool> current, bool openAI, bool seed)
    {
        var voice = new ComboBox { Header = "Voice", ItemsSource = new[] { "Marin", "Bailin", "Tanyang", "Gleam" }, SelectedIndex = 0 };
        var wait = new CheckBox { Content = "Wait longer before replying" };
        var recent = new CheckBox { Content = "Share up to 3 recent text messages I wrote here" };
        var keep = new CheckBox { Content = "Keep automatic captions in this chat" };
        var explanation = new TextBlock
        {
            Text = "OpenAI processes your voice and selected context for this AI call. Tormie does not save audio. Calls last up to 10 minutes. Use headphones to avoid echo.",
            TextWrapping = TextWrapping.Wrap
        };
        if (!openAI && !seed) return false;
        const string doubao = "Doubao · Seeduplex 3.0";
        var model = new ComboBox
        {
            Header = "Model", ItemsSource = openAI ? new[] { "GPT-Live 1.2", doubao } : new[] { doubao },
            SelectedIndex = 0, IsEnabled = openAI && seed, Visibility = seed ? Visibility.Visible : Visibility.Collapsed
        };
        var original = explanation.Text;
        bool UseSeed() => seed && model.SelectedItem as string == doubao;
        void UpdateOptions()
        {
            recent.IsChecked = keep.IsChecked = false;
            voice.Visibility = recent.Visibility = UseSeed() ? Visibility.Collapsed : Visibility.Visible;
            explanation.Text = UseSeed()
                ? "Volcengine processes your voice and may retain recent turns. No notes or chat history are shared. Tormie does not save audio. Calls last up to 10 minutes. Use headphones to avoid echo."
                : original;
        }
        model.SelectionChanged += (_, _) => UpdateOptions();
        UpdateOptions();
        var setup = new ContentDialog
        {
            XamlRoot = root.XamlRoot, Title = "Talk with Tormie", PrimaryButtonText = "Start call", CloseButtonText = "Cancel",
            Content = new StackPanel { Spacing = 10, Children = { model, voice, wait, recent, keep, explanation } }
        };
        if (await setup.ShowAsync() != ContentDialogResult.Primary || !current()) return false;
        var options = new CallSettings(conversation, UseSeed() ? "vv" : ((string)voice.SelectedItem).ToLowerInvariant(),
            wait.IsChecked == true, recent.IsChecked == true, keep.IsChecked == true, UseSeed());
        var status = new TextBlock { Text = "Connecting…" };
        var words = new TextBlock { TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true };
        var transcript = new ScrollViewer { Height = 200, Content = words };
        var captions = new ToggleSwitch { Header = "Captions", IsOn = true };
        captions.Toggled += (_, _) => transcript.Visibility = captions.IsOn ? Visibility.Visible : Visibility.Collapsed;
        var mute = new Button { Content = "Mute", IsEnabled = false, MinHeight = 44 };
        var mark = new Button { Content = "Mark my last words", IsEnabled = false, MinHeight = 44 };
        var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12, Children = { mute, mark } };
        var panel = new StackPanel { Spacing = 12, Children = { status, transcript, captions, buttons } };
        var dialog = new ContentDialog
        {
            XamlRoot = root.XamlRoot, Title = "Talk with Tormie", Content = panel, CloseButtonText = "Cancel"
        };
        using var lifetime = new CancellationTokenSource();
        var active = false;
        var closing = false;
        var finished = false;
        var muted = false;
        var saved = false;
        var lines = new SortedDictionary<int, CallUpdate>();
        var marks = new SortedSet<int>();
        int? mine = null;
        var watch = new Stopwatch();
        var timer = root.DispatcherQueue.CreateTimer();
        timer.Interval = TimeSpan.FromMilliseconds(250);
        VoiceCall? session = null;
        var audioFormat = new WaveFormat(24000, 16, 1);
        using var mic = new WaveInEvent { WaveFormat = audioFormat, BufferMilliseconds = 40, NumberOfBuffers = 3 };
        using var player = new WaveOutEvent { DesiredLatency = 110, NumberOfBuffers = 3 };
        var playback = new BufferedWaveProvider(audioFormat) { BufferDuration = TimeSpan.FromMilliseconds(500), DiscardOnBufferOverflow = true };
        void StopMedia()
        {
            if (!active) return;
            active = false;
            try { mic.StopRecording(); } catch { }
            try { player.Stop(); } catch { }
            playback.ClearBuffer();
            mute.IsEnabled = mark.IsEnabled = false;
        }
        timer.Tick += (_, _) =>
        {
            if (!current() || session?.OwnerCurrent == false)
            {
                StopMedia();
                lifetime.Cancel();
                dialog.Hide();
                return;
            }
            // A service-initiated end also stops the writer. Leave results and
            // marked words available while the final receipt returns to the UI.
            if (active && session != null && (session.TimedOut || !session.Current))
            {
                StopMedia();
                if (session.TimedOut) lifetime.Cancel();
            }
            else if (active) status.Text = watch.Elapsed.ToString(@"mm\:ss") + (muted ? "   Microphone off" : "   Listening");
        };
        dialog.Closing += (_, args) =>
        {
            if (finished || !current() || lifetime.IsCancellationRequested) return;
            if (active || closing)
            {
                args.Cancel = true;
                if (closing) return;
                closing = true;
                StopMedia();
                status.Text = "Ending call…";
                session?.End();
            }
            else lifetime.Cancel();
        };
        mute.Click += (_, _) =>
        {
            if (!active || session == null) return;
            mute.IsEnabled = false;
            session.Mute(!muted);
            muted = true;
        };
        mark.Click += (_, _) =>
        {
            if (!active || mine is not int id) return;
            marks.Add(id);
            mark.Content = "Marked";
            mark.IsEnabled = false;
        };
        var progress = new Progress<CallUpdate>(item =>
        {
            if (finished || !current()) return;
            if (item.Type == "muted")
            {
                muted = item.Text == "on";
                mute.Content = muted ? "Unmute" : "Mute";
                mute.IsEnabled = active;
                return;
            }
            lines[item.Id] = item;
            if (item.Speaker == "user" && !string.IsNullOrWhiteSpace(item.Text))
            {
                mine = item.Id;
                mark.IsEnabled = !marks.Contains(item.Id);
                mark.Content = mark.IsEnabled ? "Mark my last words" : "Marked";
            }
            words.Text = string.Join("\n\n", lines.Values.TakeLast(8)
                .Select(v => (v.Speaker == "user" ? "You · " : "Tormie · ") + v.Text?.Trim()));
            transcript.ChangeView(null, transcript.ScrollableHeight, null);
        });
        async Task RunAsync()
        {
            string outcome;
            var capturing = false;
            try
            {
                session = await workspace.ConnectCallAsync(options, lifetime.Token);
                if (lifetime.IsCancellationRequested || !current()) return;
                player.PlaybackStopped += (_, e) =>
                {
                    if (active && e.Exception != null)
                        root.DispatcherQueue.TryEnqueue(() => { if (active) { StopMedia(); lifetime.Cancel(); } });
                };
                player.Init(playback);
                mic.DataAvailable += (_, e) => session.Capture(e.Buffer, e.BytesRecorded);
                mic.RecordingStopped += (_, e) => { if (active && e.Exception != null) lifetime.Cancel(); };
                active = true;
                player.Play();
                mic.StartRecording();
                capturing = true;
                watch.Start();
                dialog.CloseButtonText = "End call";
                mute.IsEnabled = true;
                var end = await session.ListenAsync((bytes, count) =>
                {
                    if (playback.BufferedBytes + count > playback.BufferLength) playback.ClearBuffer();
                    playback.AddSamples(bytes, 0, count);
                }, progress, lifetime.Token, playback.ClearBuffer);
                saved = end.Saved;
                outcome = VoiceCall.DescribeEnd(end.Reason, options.Keep, saved);
            }
            catch (Exception) when (capturing) { outcome = VoiceCall.DescribeEnd("call_disconnected", options.Keep, false); }
            catch (InvalidDataException error) when (session == null) { outcome = error.Message; }
            catch { outcome = "Call stopped. Check your connection and audio devices."; }
            finally { StopMedia(); finished = true; }
            if (!current()) return;
            status.TextWrapping = TextWrapping.Wrap;
            status.Text = outcome;
            dialog.CloseButtonText = "Done";
            panel.Children.Clear();
            panel.Children.Add(status);
            if (marks.Count == 0) return;
            var review = new TextBox { Header = "Your marked words · edit before copying", AcceptsReturn = true,
                MaxHeight = 150, TextWrapping = TextWrapping.Wrap, Text = string.Join("\n", marks.Select(id => lines[id].Text)) };
            var copy = new Button { Content = "Copy text" };
            copy.Click += (_, _) =>
            {
                if (!current()) return;
                try
                {
                    var package = new DataPackage();
                    package.SetText(review.Text);
                    Clipboard.SetContent(package);
                    copy.Content = "Copied";
                }
                catch { review.SelectAll(); }
            };
            panel.Children.Add(review);
            panel.Children.Add(copy);
        }
        var show = dialog.ShowAsync();
        timer.Start();
        var operation = RunAsync();
        try { await show; }
        finally
        {
            timer.Stop();
            StopMedia();
            lifetime.Cancel();
            await operation;
            session?.Dispose();
        }
        return saved;
    }
}
