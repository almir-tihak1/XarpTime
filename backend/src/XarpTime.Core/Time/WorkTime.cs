using NodaTime;

namespace XarpTime.Core.Time;

/// <summary>
/// The agreed rules the app starts with: 7.5 hours a working day, 150 hours a month, 25 vacation days a year.
/// Admins change them in the settings (<see cref="RuleSet"/>); these are the first rules and the defaults.
/// </summary>
public static class WorkRules
{
    public const int DailyMinutes = 450;
    public const int MonthlyMinutes = 9000;
    public const decimal VacationDaysPerYear = 25;
}

/// <summary>Adds up working time. Breaks never count. Work over midnight counts on each day for its own part.</summary>
public static class WorkTime
{
    /// <summary>Working minutes inside the interval. Running work counts until <paramref name="now"/>.</summary>
    public static int Minutes(IEnumerable<TimeEntry> entries, Interval range, Instant now)
    {
        var total = Duration.Zero;
        foreach (var entry in entries)
        {
            if (entry.Kind != EntryKind.Work) continue;
            var start = Max(entry.StartedAt, range.Start);
            var end = Min(entry.EndedAt ?? Max(now, entry.StartedAt), range.End);
            if (end > start) total += end - start;
        }
        return (int)total.TotalMinutes;
    }

    /// <summary>
    /// Working minutes on each day from <paramref name="from"/> to <paramref name="to"/>, both included. Each entry is
    /// cut at midnight, so the same as <see cref="Minutes"/> for each day, but in one pass over the entries.
    /// </summary>
    public static Dictionary<LocalDate, int> MinutesByDay(IReadOnlyCollection<TimeEntry> entries, LocalDate from, LocalDate to, Instant now)
    {
        var range = WorkCalendar.BoundsOf(from, to);
        var totals = new Dictionary<LocalDate, Duration>();
        foreach (var entry in entries)
        {
            if (entry.Kind != EntryKind.Work) continue;
            var start = Max(entry.StartedAt, range.Start);
            var end = Min(entry.EndedAt ?? Max(now, entry.StartedAt), range.End);
            while (start < end)
            {
                var day = WorkCalendar.DayOf(start);
                var piece = Min(end, WorkCalendar.BoundsOf(day).End);
                totals[day] = totals.GetValueOrDefault(day) + (piece - start);
                start = piece;
            }
        }

        var days = new Dictionary<LocalDate, int>();
        for (var day = from; day <= to; day = day.PlusDays(1)) days[day] = (int)totals.GetValueOrDefault(day).TotalMinutes;
        return days;
    }

    private static Instant Max(Instant a, Instant b) => a > b ? a : b;

    private static Instant Min(Instant a, Instant b) => a < b ? a : b;
}
