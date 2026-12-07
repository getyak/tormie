namespace Tormie.Windows.App.Views;

/// <summary>Pages expose the window level shortcuts without knowing about the window.</summary>
public interface IWorkspacePage
{
    void FocusSearch();

    void CreateNew();

    void Save();

    void Dismiss();
}
