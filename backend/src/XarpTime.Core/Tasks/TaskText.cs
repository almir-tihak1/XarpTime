using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace XarpTime.Core.Tasks;

/// <summary>
/// Search text rules. The database builds task texts with lower(unaccent(...)); typed words go through
/// <see cref="Normalize"/>, which gives the same result, so "cevapi" finds "Ćevapi" and "strasse" finds "Straße".
/// </summary>
public static partial class TaskText
{
    public static string Normalize(string text)
    {
        var lower = text.ToLowerInvariant()
            .Replace("ß", "ss").Replace("đ", "d").Replace("ø", "o").Replace("æ", "ae").Replace("œ", "oe").Replace("ł", "l");
        var decomposed = lower.Normalize(NormalizationForm.FormD);
        var result = new StringBuilder(decomposed.Length);
        foreach (var c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) result.Append(c);
        }
        return result.ToString().Normalize(NormalizationForm.FormC);
    }

    public static string[] Words(string query) =>
        Normalize(query).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>A task number path or the start of one: 100-12345-111, 100-, 100-123.</summary>
    public static bool IsNumberPath(string query) => NumberPathPattern().IsMatch(query);

    /// <summary>Three or more digits: could be an Acme order number that is not in the list yet.</summary>
    public static bool IsOrderNumber(string query) => OrderNumberPattern().IsMatch(query);

    /// <summary>Numbers may not contain spaces or dashes, because the dash joins numbers into a path.</summary>
    public static bool IsValidNumber(string number) => number.Length <= WorkTask.NumberMax && ValidNumberPattern().IsMatch(number);

    [GeneratedRegex(@"^\d+(-\d*)+$")]
    private static partial Regex NumberPathPattern();

    [GeneratedRegex(@"^\d{3,}$")]
    private static partial Regex OrderNumberPattern();

    [GeneratedRegex(@"^[^\s-]+$")]
    private static partial Regex ValidNumberPattern();
}
