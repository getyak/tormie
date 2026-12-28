using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.App.ViewModels;
using Windows.Media.Core;
using Windows.Media.Playback;

namespace Tormie.Windows.App.Views;

internal static class VoicePreview
{
    // The dialog owns one audio session. No video surface or system transport bar.
    public static async Task ShowAsync(ContentDialog dialog, MediaSource source)
    {
        using var player = new MediaPlayer { AutoPlay = false };
        player.CommandManager.IsEnabled = false;
        var session = player.PlaybackSession;
        var icon = new SymbolIcon(Symbol.Play);
        var play = new Button
        {
            Style = (Style)Application.Current.Resources["TormiePrimaryButton"],
            Content = icon, Width = 40, Height = 40, Padding = new Thickness(0),
            CornerRadius = new CornerRadius(20), IsEnabled = false
        };
        var seek = new Slider
        {
            Minimum = 0, Maximum = 1, StepFrequency = 0.1, SmallChange = 5, LargeChange = 15,
            IsThumbToolTipEnabled = false, IsEnabled = false
        };
        var time = new TextBlock { Text = "0:00 / –:––", FontSize = 12 };
        var speed = new Button
        {
            Style = (Style)Application.Current.Resources["TormieQuietButton"],
            Padding = new Thickness(6, 4, 6, 4), MinWidth = 60, IsEnabled = false,
            Content = VoiceTimeline.Speed(1)
        };
        AutomationProperties.SetName(play, "Play");
        AutomationProperties.SetName(seek, "Playback position in seconds");
        AutomationProperties.SetName(speed, "Playback speed 1×");

        var timeline = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        timeline.Children.Add(seek);
        timeline.Children.Add(time);
        var row = new Grid { ColumnSpacing = 12, HorizontalAlignment = HorizontalAlignment.Stretch };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(timeline, 1);
        Grid.SetColumn(speed, 2);
        row.Children.Add(play);
        row.Children.Add(timeline);
        row.Children.Add(speed);
        dialog.Content = row;

        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
        bool updating = false, closed = false, failed = false;
        var queue = dialog.DispatcherQueue;
        void Refresh()
        {
            if (closed || failed) return;
            var state = session.PlaybackState;
            var duration = session.NaturalDuration;
            bool running = state is MediaPlaybackState.Playing or MediaPlaybackState.Buffering;
            play.IsEnabled = state is MediaPlaybackState.Playing or MediaPlaybackState.Paused or MediaPlaybackState.Buffering;
            speed.IsEnabled = play.IsEnabled;
            icon.Symbol = running ? Symbol.Pause : Symbol.Play;
            AutomationProperties.SetName(play, running ? "Pause" : "Play");
            seek.IsEnabled = session.CanSeek && duration > TimeSpan.Zero;
            updating = true;
            try
            {
                seek.Maximum = duration > TimeSpan.Zero ? duration.TotalSeconds : 1;
                seek.Value = Math.Clamp(session.Position.TotalSeconds, 0, seek.Maximum);
            }
            finally { updating = false; }
            time.Text = VoiceTimeline.Clock(session.Position) + " / " +
                (duration > TimeSpan.Zero ? VoiceTimeline.Clock(duration) : "–:––");
            if (running) timer.Start();
            else timer.Stop();
        }

        timer.Tick += (_, _) => Refresh();
        session.PlaybackStateChanged += (_, _) => queue.TryEnqueue(Refresh);
        session.NaturalDurationChanged += (_, _) => queue.TryEnqueue(Refresh);
        session.SeekCompleted += (_, _) => queue.TryEnqueue(Refresh);
        player.MediaOpened += (_, _) => queue.TryEnqueue(Refresh);
        player.MediaEnded += (_, _) => queue.TryEnqueue(() =>
        {
            if (closed || failed) return;
            player.Pause();
            if (session.CanSeek) session.Position = TimeSpan.Zero;
            Refresh();
        });
        player.MediaFailed += (_, _) => queue.TryEnqueue(() =>
        {
            if (closed) return;
            failed = true;
            timer.Stop();
            dialog.Content = new TextBlock
            {
                Text = "This recording cannot be played here. Use Export to save the original.",
                TextWrapping = TextWrapping.Wrap
            };
        });
        play.Click += (_, _) =>
        {
            if (session.PlaybackState is MediaPlaybackState.Playing or MediaPlaybackState.Buffering) player.Pause();
            else player.Play();
        };
        seek.ValueChanged += (_, change) =>
        {
            if (updating || !seek.IsEnabled || !session.CanSeek) return;
            var target = VoiceTimeline.Seek(change.NewValue, session.NaturalDuration);
            time.Text = VoiceTimeline.Clock(target) + " / " + VoiceTimeline.Clock(session.NaturalDuration);
            session.Position = target;
        };
        int rate = 0;
        speed.Click += (_, _) =>
        {
            rate = (rate + 1) % VoiceTimeline.Speeds.Length;
            session.PlaybackRate = VoiceTimeline.Speeds[rate];
            string label = VoiceTimeline.Speed(session.PlaybackRate);
            speed.Content = label;
            AutomationProperties.SetName(speed, "Playback speed " + label);
        };
        try
        {
            player.Source = source;
            await dialog.ShowAsync();
        }
        finally
        {
            closed = true;
            timer.Stop();
            player.Pause();
            player.Source = null;
        }
    }
}
