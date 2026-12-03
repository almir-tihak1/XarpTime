using NodaTime;
using XarpTime.Core.Time;

namespace XarpTime.Core.Tests;

public class WorkCalendarTests
{
    // Same numbers as the prototype's workday count for 2026.
    [Theory]
    [InlineData(1, 22)]
    [InlineData(2, 20)]
    [InlineData(3, 22)]
    [InlineData(4, 22)]
    [InlineData(5, 21)]
    [InlineData(6, 22)]
    [InlineData(7, 23)]
    [InlineData(8, 21)]
    [InlineData(9, 22)]
    [InlineData(10, 22)]
    [InlineData(11, 21)]
    [InlineData(12, 23)]
    public void Counts_workdays_per_month(int month, int expected)
    {
        var first = new LocalDate(2026, month, 1);
        Assert.Equal(expected, WorkCalendar.CountWorkdays(first, first.With(DateAdjusters.EndOfMonth)));
    }

    [Fact]
    public void Counts_261_workdays_in_2026() =>
        Assert.Equal(261, WorkCalendar.CountWorkdays(new LocalDate(2026, 1, 1), new LocalDate(2026, 12, 31)));

    [Fact]
    public void Public_holidays_are_ordinary_workdays() =>
        Assert.True(WorkCalendar.IsWorkday(new LocalDate(2026, 5, 1))); // Friday, Labour Day

    [Theory]
    [InlineData(2026, 11, 28)]
    [InlineData(2026, 11, 29)]
    public void Weekends_are_not_workdays(int year, int month, int day) =>
        Assert.False(WorkCalendar.IsWorkday(new LocalDate(year, month, day)));

    [Fact]
    public void A_range_that_ends_before_it_starts_has_no_workdays() =>
        Assert.Equal(0, WorkCalendar.CountWorkdays(new LocalDate(2026, 2, 10), new LocalDate(2026, 2, 9)));

    [Theory]
    [InlineData(2026, 3, 29, 23)]  // clocks go forward
    [InlineData(2026, 10, 25, 25)] // clocks go back
    [InlineData(2026, 6, 1, 24)]
    public void Days_follow_the_clock_change(int year, int month, int day, int hours) =>
        Assert.Equal(Duration.FromHours(hours), WorkCalendar.BoundsOf(new LocalDate(year, month, day)).Duration);

    [Fact]
    public void A_moment_belongs_to_the_local_day_not_the_utc_day() =>
        Assert.Equal(new LocalDate(2026, 7, 2), WorkCalendar.DayOf(Instant.FromUtc(2026, 7, 1, 22, 30)));
}
