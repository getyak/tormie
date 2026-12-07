using Microsoft.UI.Xaml;

namespace Tormie.Windows.App.Views;

public sealed partial class FatalWindow : Window
{
    public FatalWindow(string message)
    {
        InitializeComponent();
        DetailText.Text = message;
    }
}
