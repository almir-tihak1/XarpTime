using NodaTime;
using NodaTime.TimeZones;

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

    /// <summary>A date and time on the company clock as a moment. In the hour the clock goes back, the first one.</summary>
    public static Instant ToInstant(LocalDateTime local) => Zone.ResolveLocal(local, Resolvers.LenientResolver).ToInstant();

    public static LocalDateTime ToLocal(Instant moment) => moment.InZone(Zone).LocalDateTime;

    /// <summary>Monday of the week the day is in.</summary>
    public static LocalDate WeekStart(LocalDate day) => day.DayOfWeek == IsoDayOfWeek.Monday ? day : day.Previous(IsoDayOfWeek.Monday);

    /// <summary>The moments from the start of <paramref name="from"/> to the end of <paramref name="to"/>.</summary>
    public static Interval BoundsOf(LocalDate from, LocalDate to) => new(BoundsOf(from).Start, BoundsOf(to).End);
}
