using System.Text.Json;

namespace Tormie.Windows.App.Infrastructure;

/// <summary>Small JSON-backed settings file under the user profile (no package identity needed).</summary>
public sealed class LocalSettings
{
    private readonly string _path;
    private Dictionary<string, JsonElement> _values;

    public LocalSettings()
    {
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Tormie");
        Directory.CreateDirectory(root);
        _path = Path.Combine(root, "settings.json");
        _values = Load();
    }

    private Dictionary<string, JsonElement> Load()
    {
        try
        {
            if (File.Exists(_path))
            {
                var json = File.ReadAllText(_path);
                var parsed = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(json);
                if (parsed is not null)
                {
                    return parsed;
                }
            }
        }
        catch (Exception)
        {
            // Fall through to an empty settings file.
        }

        return new Dictionary<string, JsonElement>(StringComparer.Ordinal);
    }

    private void Save()
    {
        try
        {
            var json = JsonSerializer.Serialize(_values);
            File.WriteAllText(_path, json);
        }
        catch (Exception)
        {
            // Settings are a convenience; failing to persist them must not break the app.
        }
    }

    public string? GetString(string key)
    {
        return _values.TryGetValue(key, out var element) && element.ValueKind == JsonValueKind.String
            ? element.GetString()
            : null;
    }

    public void SetString(string key, string value)
    {
        _values[key] = JsonSerializer.SerializeToElement(value);
        Save();
    }

    public void SetWindowPlacement(int left, int top, int width, int height)
    {
        SetString("window.left", left.ToString());
        SetString("window.top", top.ToString());
        SetString("window.width", width.ToString());
        SetString("window.height", height.ToString());
    }

    public (int Left, int Top, int Width, int Height)? GetWindowPlacement()
    {
        try
        {
            var left = GetString("window.left");
            var top = GetString("window.top");
            var width = GetString("window.width");
            var height = GetString("window.height");
            if (left is null || top is null || width is null || height is null)
            {
                return null;
            }

            return (int.Parse(left), int.Parse(top), int.Parse(width), int.Parse(height));
        }
        catch (Exception)
        {
            return null;
        }
    }
}
