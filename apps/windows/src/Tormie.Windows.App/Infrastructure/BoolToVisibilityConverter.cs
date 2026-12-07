using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Data;

namespace Tormie.Windows.App.Infrastructure;

/// <summary>Converts a boolean to Visibility; set Invert to collapse when true.</summary>
public sealed partial class BoolToVisibilityConverter : IValueConverter
{
    public bool Invert { get; set; }

    public object Convert(object value, Type targetType, object parameter, string language)
    {
        var flag = value is bool b && b;
        if (Invert)
        {
            flag = !flag;
        }

        return flag ? Visibility.Visible : Visibility.Collapsed;
    }

    public object ConvertBack(object value, Type targetType, object parameter, string language) =>
        value is Visibility visibility && visibility == Visibility.Visible ? !Invert : Invert;
}
