using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Tormie.Windows.App.ViewModels;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.Views;

public sealed partial class SpacesPage : Page, IWorkspacePage
{
    private readonly SpacesViewModel _viewModel;

    public SpacesPage(IWorkspaceController controller)
    {
        InitializeComponent();

        _viewModel = new SpacesViewModel(controller);
        RootGrid.DataContext = _viewModel;

        Loaded += async (_, _) => await _viewModel.LoadAsync();
    }

    public void FocusSearch()
    {
    }

    public void CreateNew()
    {
    }

    public void Save()
    {
    }

    public void Dismiss()
    {
    }

    private void OnPanelSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (PanelList.SelectedItem is PanelSummary panel)
        {
            _viewModel.SelectedPanel = panel;
        }
    }

    private async void OnUpdateStatusClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: SpaceItem item })
            await _viewModel.UpdateStatusAsync(item);
    }
}
