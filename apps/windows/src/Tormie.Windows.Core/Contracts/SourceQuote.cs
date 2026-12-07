namespace Tormie.Windows.Core.Contracts;

/// <summary>
/// Builds the citation quote carried by a source reference.
///
/// The service validates a quote against the cited version: it must be an exact
/// substring of that version's saved text. A quote is therefore never trimmed,
/// re-flowed, collapsed or suffixed with an ellipsis. Only the label shown in the
/// interface may be flattened, and that label is never sent.
/// </summary>
public static class SourceQuote
{
    /// <summary>The default excerpt length, counted in code points rather than UTF-16 units.</summary>
    public const int DefaultMaxCodePoints = 120;

    /// <summary>
    /// Returns a verbatim prefix of <paramref name="text"/>, cut on a code point
    /// boundary so a surrogate pair is never split. Returns null when there is no
    /// text to quote; the service then quotes the cited version itself.
    /// </summary>
    public static string? Excerpt(string? text, int maxCodePoints = DefaultMaxCodePoints)
    {
        if (string.IsNullOrEmpty(text) || maxCodePoints <= 0) return null;

        var index = 0;
        var codePoints = 0;
        while (index < text.Length && codePoints < maxCodePoints)
        {
            var pair = char.IsHighSurrogate(text[index])
                       && index + 1 < text.Length
                       && char.IsLowSurrogate(text[index + 1]);
            index += pair ? 2 : 1;
            codePoints++;
        }

        return text[..index];
    }

    /// <summary>
    /// A single-line label for a quote. This is display only: it is never used as
    /// the citation payload, because the service would reject a quote it cannot
    /// find in the cited version.
    /// </summary>
    public static string Label(string? quote, int maxLength = 80)
    {
        if (string.IsNullOrEmpty(quote)) return string.Empty;
        var flat = quote.ReplaceLineEndings(" ").Trim();
        return flat.Length <= maxLength ? flat : flat[..maxLength] + "...";
    }
}
