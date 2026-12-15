using NodaTime;

namespace XarpTime.Core.Balances;

/// <summary>
/// Vacation days, and extra hours in minutes. The results of finished months and the vacation days their days without
/// entries take are worked out from the time, not kept as lines.
/// </summary>
public enum BalanceAccount
{
    Days,
    Minutes,
}

public enum BalanceKind
{
    /// <summary>The state on the day the person starts using the app. Earlier days are not counted again.</summary>
    Opening,

    /// <summary>The yearly vacation days, on 1 January.</summary>
    Yearly,

    /// <summary>Days of an approved vacation taken off, or given back when it is cancelled.</summary>
    Vacation,

    /// <summary>A change an admin makes by hand, with a reason.</summary>
    Correction,
}

/// <summary>
/// One line on a person's account. A balance is the sum of its lines, so it carries into the next year by itself
/// and every change leaves a trace. Lines are never changed or deleted; a mistake is undone by an opposite line.
/// </summary>
public class BalanceEntry
{
    public const int NoteMax = 500;

    public long Id { get; init; }

    public Guid UserId { get; init; }

    public BalanceAccount Account { get; init; }

    public BalanceKind Kind { get; init; }

    /// <summary>The day the line counts from.</summary>
    public LocalDate Date { get; init; }

    /// <summary>Days, or minutes. Negative takes away.</summary>
    public decimal Amount { get; init; }

    public Guid? AbsenceId { get; init; }

    public string? Note { get; init; }

    public Instant CreatedAt { get; init; }

    /// <summary>Who caused the line. Empty for lines the app adds by itself, such as the yearly days.</summary>
    public Guid? CreatedBy { get; init; }
}
