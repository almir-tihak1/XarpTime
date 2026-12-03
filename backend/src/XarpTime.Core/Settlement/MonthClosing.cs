using NodaTime;

namespace XarpTime.Core.Settlement;

/// <summary>
/// A month an admin closed for one person: the figures at that moment, which also went onto the person's accounts.
/// After closing, time and absences in the month cannot change. Reopening keeps this row, marks it reopened with a
/// reason and puts opposite lines on the accounts; closing again makes a new row. Months close in order.
/// </summary>
public class MonthClosing
{
    public const int ReasonMax = 500;

    public Guid Id { get; init; } = Guid.CreateVersion7();

    public Guid UserId { get; init; }

    /// <summary>The first day of the month.</summary>
    public LocalDate Month { get; init; }

    public LocalDate CountedFrom { get; init; }

    public LocalDate CountedTo { get; init; }

    public int Workdays { get; init; }

    public int NormMinutes { get; init; }

    public int WorkedMinutes { get; init; }

    public int RecognizedMinutes { get; init; }

    public int ResultMinutes { get; init; }

    public decimal VacationDays { get; init; }

    public decimal SickDays { get; init; }

    public decimal PaidLeaveDays { get; init; }

    public decimal UnpaidDays { get; init; }

    public decimal UnrecordedDays { get; init; }

    /// <summary>The working days without any entry, each of which took a vacation day (half a day for a half day).</summary>
    public List<LocalDate> UnrecordedDates { get; init; } = [];

    public Instant ClosedAt { get; init; }

    public Guid ClosedBy { get; init; }

    public Instant? ReopenedAt { get; set; }

    public Guid? ReopenedBy { get; set; }

    public string? ReopenReason { get; set; }

    /// <summary>PostgreSQL's row version (xmin): reopening based on an older version is refused.</summary>
    public uint Version { get; private set; }

    /// <summary>Closed and not reopened: the month's figures are on the accounts.</summary>
    public bool IsActive => ReopenedAt is null;

    public static MonthClosing Of(MonthFigures figures, Guid userId, Guid admin, Instant now) => new()
    {
        UserId = userId,
        Month = figures.Month,
        CountedFrom = figures.From,
        CountedTo = figures.To,
        Workdays = figures.Workdays,
        NormMinutes = figures.NormMinutes,
        WorkedMinutes = figures.WorkedMinutes,
        RecognizedMinutes = figures.RecognizedMinutes,
        ResultMinutes = figures.ResultMinutes,
        VacationDays = figures.VacationDays,
        SickDays = figures.SickDays,
        PaidLeaveDays = figures.PaidLeaveDays,
        UnpaidDays = figures.UnpaidDays,
        UnrecordedDays = figures.UnrecordedDays,
        UnrecordedDates = [.. figures.UnrecordedDates],
        ClosedAt = now,
        ClosedBy = admin,
    };

    /// <summary>The closed figures in the same shape as a month that is still open.</summary>
    public MonthFigures ToFigures() => new(
        Month, CountedFrom, CountedTo, Workdays, NormMinutes, WorkedMinutes, RecognizedMinutes,
        VacationDays, SickDays, PaidLeaveDays, UnpaidDays, UnrecordedDays, UnrecordedDates);
}
