using System.Text;
using Tormie.Windows.Core.Contracts;
using Windows.Security.Cryptography;
using Windows.Security.Cryptography.DataProtection;

namespace Tormie.Windows.App.Infrastructure;

/// <summary>
/// Per-user OS-protected credential custody. Every secret is sealed with Windows DPAPI at
/// CurrentUser scope through the platform DataProtectionProvider, so the opaque session token
/// is never written to disk in the clear and another Windows account cannot read it.
/// </summary>
public sealed class DpapiCredentialVault : ICredentialVault
{
    private readonly string _directory;

    public DpapiCredentialVault(string stateRoot)
    {
        _directory = Path.Combine(stateRoot, "vault");
        Directory.CreateDirectory(_directory);
    }

    public async Task<string?> ReadSecretAsync(string name, CancellationToken ct = default)
    {
        var path = PathFor(name);
        if (!File.Exists(path)) return null;

        string stored;
        try
        {
            stored = await File.ReadAllTextAsync(path, ct).ConfigureAwait(false);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(stored)) return null;

        try
        {
            var provider = new DataProtectionProvider();
            var sealed_ = CryptographicBuffer.DecodeFromBase64String(stored.Trim());
            var plain = await provider.UnprotectAsync(sealed_).AsTask().ConfigureAwait(false);
            CryptographicBuffer.CopyToByteArray(plain, out var bytes);
            return Encoding.UTF8.GetString(bytes);
        }
        catch (Exception)
        {
            // A blob sealed for another Windows account, or a damaged file, is not readable here.
            // The caller treats it as absent and requires a fresh sign-in.
            return null;
        }
    }

    public async Task WriteSecretAsync(string name, string secret, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(secret);
        var provider = new DataProtectionProvider("LOCAL=user");
        var plain = CryptographicBuffer.CreateFromByteArray(Encoding.UTF8.GetBytes(secret));
        var sealed_ = await provider.ProtectAsync(plain).AsTask().ConfigureAwait(false);
        var encoded = CryptographicBuffer.EncodeToBase64String(sealed_);

        var path = PathFor(name);
        var temporary = path + ".tmp";
        await File.WriteAllTextAsync(temporary, encoded, ct).ConfigureAwait(false);
        File.Move(temporary, path, overwrite: true);
    }

    public Task DeleteSecretAsync(string name, CancellationToken ct = default)
    {
        var path = PathFor(name);
        if (File.Exists(path)) File.Delete(path);
        return Task.CompletedTask;
    }

    private string PathFor(string name)
    {
        var safe = new StringBuilder(name.Length);
        foreach (var character in name)
        {
            safe.Append(char.IsLetterOrDigit(character) || character is '-' or '.' or '_' ? character : '_');
        }

        var fileName = safe.Length == 0 ? "secret" : safe.ToString();
        return Path.Combine(_directory, fileName + ".dpapi");
    }
}