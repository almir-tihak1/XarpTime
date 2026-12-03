using NodaTime;
using XarpTime.Core.Time;

namespace XarpTime.Core.Absences;

/// <summary>
/// Vacation takes days from the vacation balance. Sick leave and paid leave are recognised as working time;
/// unpaid leave is not. None of the others takes vacation days.
/// </summary>
public enum AbsenceKind
{
    Vacation,
    Sick,
    PaidLeave,
    UnpaidLeave,
}

/// <summary>
/// Pending → Approved or Rejected by an admin, or Withdrawn by the person. Approved → CancelRequested by the person,
/// then Cancelled or back to Approved by an admin. An admin may also cancel an approved absence directly.
/// Nothing is ever deleted.
/// </summary>
public enum AbsenceStatus
{
    Pending,
    Approved,
    Rejected,
    Withdrawn,
    CancelRequested,
    Cancelled,
}

/// <summary>Days away from work, from the first to the last day, both included.</summary>
public class Absence
{
    public const int NoteMax = 500;

    /// <summary>The longest absence in one request, in calendar days.</summary>
    public const int SpanMax = 366;

    public Guid Id { get; init; } = Guid.CreateVersion7();

    public Guid UserId { get; init; }

    public AbsenceKind Kind { get; init; }

    public LocalDate FirstDay { get; init; }

    public LocalDate LastDay { get; init; }

    /// <summary>Only for one day of vacation: half a day.</summary>
    public bool HalfDay { get; init; }

    public string? Note { get; init; }

    public AbsenceStatus Status { get; set; }

    public Instant RequestedAt { get; init; }

    /// <summary>The admin who made the last decision.</summary>
    public Guid? DecidedBy { get; set; }

    public Instant? DecidedAt { get; set; }

    /// <summary>The admin's reason for a refusal or a cancellation, if one was given.</summary>
    public string? DecisionNote { get; set; }

    public uint Version { get; private set; }

    /// <summary>Still counts: waiting, approved, or approved with a cancellation asked for.</summary>
    public bool IsActive => Status is AbsenceStatus.Pending or AbsenceStatus.Approved or AbsenceStatus.CancelRequested;

    /// <summary>Approved, also while a cancellation waits for the admin.</summary>
    public bool IsApproved => Status is AbsenceStatus.Approved or AbsenceStatus.CancelRequested;

    /// <summary>Working days the absence covers. Weekends never count.</summary>
    public decimal Days => DaysIn(FirstDay, LastDay);

    /// <summary>Working days of the absence from <paramref name="from"/> to <paramref name="to"/>, both included.</summary>
    public decimal DaysIn(LocalDate from, LocalDate to)
    {
        var first = FirstDay > from ? FirstDay : from;
        var last = LastDay < to ? LastDay : to;
        if (last < first) return 0;
        var workdays = WorkCalendar.CountWorkdays(first, last);
        return HalfDay ? workdays * 0.5m : workdays;
    }
}
