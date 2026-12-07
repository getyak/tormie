using System;
using System.Globalization;

namespace Tormie.Windows.Core.Contracts;

/// <summary>
/// The service stores instants as <c>Date.prototype.toISOString()</c> output and compares some of
/// them by string, not by instant: exactly three fractional digits and a trailing <c>Z</c>. Other
/// ISO spellings parse but never compare equal, so any time this client sends as a token the
/// service validates by string has to go through here.
/// </summary>
public static class ServiceTime
{
    private const string Pattern = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'";

    public static string Format(DateTimeOffset value) =>
        value.ToUniversalTime().ToString(Pattern, CultureInfo.InvariantCulture);

    public static string? Format(DateTimeOffset? value) => value is null ? null : Format(value.Value);
}
