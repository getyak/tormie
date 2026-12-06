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

    private void OnItemSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ItemList.SelectedItem is SpaceItem item)
        {
            _viewModel.SelectedItem = item;
        }
    }

    private void OnStatusChanged(object sender, SelectionChangedEventArgs e)
    {
        if (sender is ComboBox box && box.SelectedItem is ComboBoxItem entry && box.Tag is SpaceItem item)
        {
            _viewModel.SelectedItem = item;
            _viewModel.SelectedStatus = entry.Content?.ToString() ?? "open";
        }
    }

    private void OnUpdateStatusClick(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement element && element.Tag is SpaceItem item)
        {
            _viewModel.SelectedItem = item;
            _viewModel.UpdateStatusCommand.Execute(null);
        }
    }

    private void OnAddItemClick(object sender, RoutedEventArgs e)
    {
        _viewModel.NewItemTitle = NewTitleBox.Text;
        _viewModel.NewItemText = NewTextBox.Text;
        _viewModel.CreateItemCommand.Execute(null);
        NewTitleBox.Text = string.Empty;
        NewTextBox.Text = string.Empty;
    }
}
