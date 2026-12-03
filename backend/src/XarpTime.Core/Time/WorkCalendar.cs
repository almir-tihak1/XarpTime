using NodaTime;

namespace XarpTime.Core.Time;

/// <summary>
/// Company calendar. Every Monday to Friday is a working day; there are no public holidays (agreed rule).
/// Times are stored in UTC and turned into days in the company time zone.
/// </summary>
public static class WorkCalendar
{
    public static readonly DateTimeZone Zone = DateTimeZoneProviders.Tzdb["Europe/Sarajevo"];

    public static bool IsWorkday(LocalDate day) =>
        day.DayOfWeek is not (IsoDayOfWeek.Saturday or IsoDayOfWeek.Sunday);

    /// <summary>Working days from <paramref name="from"/> to <paramref name="to"/>, both included.</summary>
    public static int CountWorkdays(LocalDate from, LocalDate to)
    {
        var count = 0;
        for (var day = from; day <= to; day = day.PlusDays(1))
        {
            if (IsWorkday(day)) count++;
        }
        return count;
    }

    public static LocalDate DayOf(Instant moment) => moment.InZone(Zone).Date;

    /// <summary>The moments a day starts and ends. A day is 23 or 25 hours long when the clock changes.</summary>
    public static Interval BoundsOf(LocalDate day) =>
        new(Zone.AtStartOfDay(day).ToInstant(), Zone.AtStartOfDay(day.PlusDays(1)).ToInstant());
}
