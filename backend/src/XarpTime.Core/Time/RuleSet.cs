using NodaTime;

namespace XarpTime.Core.Time;

/// <summary>
/// The company's working rules from <see cref="ValidFrom"/> on: the hours of a working day, the monthly norm, and the
/// vacation days a new person gets a year. A change always starts on the first day of a month and only applies from
/// there, so earlier months keep the rules they had.
/// </summary>
public class RuleSet
{
    public const int DailyMax = 24 * 60;
    public const int MonthlyMax = 31 * 24 * 60;
    public const decimal VacationDaysMax = 60;

    /// <summary>The first rules: from long before anyone used the app.</summary>
    public static readonly LocalDate Beginning = new(2000, 1, 1);

    /// <summary>The first day of a month.</summary>
    public LocalDate ValidFrom { get; init; }

    public int DailyMinutes { get; set; } = WorkRules.DailyMinutes;

    public int MonthlyMinutes { get; set; } = WorkRules.MonthlyMinutes;

    /// <summary>Offered for a new person. Each person has their own number, which an admin can change.</summary>
    public decimal VacationDays { get; set; } = WorkRules.VacationDaysPerYear;

    public Instant CreatedAt { get; set; }

    /// <summary>Who set the rules; nobody for the first rules, which came with the app.</summary>
    public Guid? CreatedBy { get; set; }

    public static RuleSet Default => new() { ValidFrom = Beginning };
}

/// <summary>All rules over time. <see cref="For"/> gives the rules of a day.</summary>
public sealed class RuleBook
{
    private readonly List<RuleSet> sets;

    public RuleBook(IEnumerable<RuleSet> sets)
    {
        this.sets = [.. sets.OrderBy(s => s.ValidFrom)];
        if (this.sets.Count == 0) this.sets.Add(RuleSet.Default);
    }

    public static RuleBook Default { get; } = new([]);

    public IReadOnlyList<RuleSet> All => sets;

    /// <summary>The rules in force on the day. Before the first rules: the first rules.</summary>
    public RuleSet For(LocalDate day)
    {
        var found = sets[0];
        foreach (var set in sets)
        {
            if (set.ValidFrom > day) break;
            found = set;
        }
        return found;
    }

    /// <summary>The hours a working day asks for; nothing on a weekend.</summary>
    public int DayTarget(LocalDate day) => WorkCalendar.IsWorkday(day) ? For(day).DailyMinutes : 0;

    /// <summary>The day targets of all days from one to another, both included.</summary>
    public int Target(LocalDate from, LocalDate to)
    {
        var minutes = 0;
        for (var day = from; day <= to; day = day.PlusDays(1)) minutes += DayTarget(day);
        return minutes;
    }
}
