using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Settings;
using XarpTime.Core.Absences;
using XarpTime.Core.Balances;
using XarpTime.Core.Settlement;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Settlement;

/// <summary>Finished: over, and on the accounts. Running: the current month, which counts once it is over.</summary>
public enum MonthState
{
    Running,
    Finished,
}

/// <summary>
/// A person as the settlement sees them. Counted from <paramref name="Start"/>: the later of the first day of work
/// and the day of the opening balance. Earlier days are in the opening balance and are never counted again.
/// </summary>
public sealed record CountedPerson(User User, LocalDate Start)
{
    public Guid Id => User.Id;

    public LocalDate FirstMonth => MonthSettlement.FirstOf(Start);

    /// <summary>The days of the month that count for the person; null when none do.</summary>
    public (LocalDate From, LocalDate To)? DaysIn(LocalDate month) => MonthSettlement.CountedDays(month, Start, User.EmployedTo);

    public static CountedPerson Of(User user) => new(user, user.CountedFrom);

    public static List<CountedPerson> Of(IEnumerable<User> users) => [.. users.Select(Of)];
}

/// <summary>
/// Everything needed to work out the accounts of some people, loaded once: their time and approved absences from the
/// first month that counts for any of them up to today, and all their account lines. Every month is worked out from
/// the time as it stands. A finished month puts its result on the hours account and takes a vacation day for each
/// working day without any entry; the running month counts once it is over.
/// </summary>
public sealed class SettlementBook
{
    private readonly Dictionary<Guid, CountedPerson> people;
    private readonly Dictionary<Guid, Dictionary<LocalDate, int>> worked;
    private readonly Dictionary<Guid, List<Absence>> absences;
    private readonly Dictionary<Guid, List<BalanceEntry>> lines;
    private readonly Dictionary<(Guid Person, LocalDate Month), MonthFigures?> months = [];

    private SettlementBook(
        RuleBook rules, LocalDate today, Dictionary<Guid, CountedPerson> people, Dictionary<Guid, Dictionary<LocalDate, int>> worked,
        Dictionary<Guid, List<Absence>> absences, Dictionary<Guid, List<BalanceEntry>> lines)
    {
        Rules = rules;
        Today = today;
        this.people = people;
        this.worked = worked;
        this.absences = absences;
        this.lines = lines;
    }

    public RuleBook Rules { get; }

    public LocalDate Today { get; }

    /// <summary>Loads the people's time and approved absences from their first counted month to today, and their account lines.</summary>
    public static async Task<SettlementBook> LoadAsync(
        AppDbContext db, IReadOnlyCollection<CountedPerson> people, Instant now, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(now);
        var ids = people.Select(p => p.Id).ToList();
        var from = people.Count == 0 ? MonthSettlement.FirstOf(today) : people.Min(p => p.FirstMonth);
        if (from > today) from = MonthSettlement.FirstOf(today);
        var to = MonthSettlement.LastOf(today);
        var bounds = WorkCalendar.BoundsOf(from, to);
        var timeEntries = await db.TimeEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && e.StartedAt < bounds.End && (e.EndedAt == null || e.EndedAt > bounds.Start))
            .ToListAsync(cancel);
        var approved = await db.Absences.AsNoTracking()
            .Where(a => ids.Contains(a.UserId) && a.FirstDay <= to && a.LastDay >= from
                && (a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .ToListAsync(cancel);
        var accountLines = await db.BalanceEntries.AsNoTracking().Where(e => ids.Contains(e.UserId)).ToListAsync(cancel);

        var byPerson = timeEntries.GroupBy(e => e.UserId).ToDictionary(g => g.Key, g => g.ToList());
        return new SettlementBook(
            await db.RulesAsync(cancel),
            today,
            people.ToDictionary(p => p.Id),
            ids.ToDictionary(id => id, id => WorkTime.MinutesByDay(byPerson.GetValueOrDefault(id) ?? [], from, to, now)),
            approved.GroupBy(a => a.UserId).ToDictionary(g => g.Key, g => g.ToList()),
            accountLines.GroupBy(e => e.UserId).ToDictionary(g => g.Key, g => g.ToList()));
    }

    /// <summary>Finished once its last day is over; until then running.</summary>
    public MonthState StateOf(LocalDate month) => MonthSettlement.LastOf(month) < Today ? MonthState.Finished : MonthState.Running;

    /// <summary>
    /// The month's figures, worked out from the time now. Null when no day of the month counts for the person or the
    /// month has not started. In the running month, days without time count only up to yesterday.
    /// </summary>
    public MonthFigures? FiguresOf(CountedPerson person, LocalDate month)
    {
        var first = MonthSettlement.FirstOf(month);
        if (months.TryGetValue((person.Id, first), out var known)) return known;
        MonthFigures? figures = null;
        if (first <= Today && person.DaysIn(first) is { } days)
        {
            var settledTo = MonthSettlement.LastOf(first) < Today ? MonthSettlement.LastOf(first) : Today.PlusDays(-1);
            var rules = Rules.For(first);
            figures = MonthSettlement.Calculate(
                first, days.From, days.To, worked.GetValueOrDefault(person.Id) ?? new Dictionary<LocalDate, int>(),
                absences.GetValueOrDefault(person.Id) ?? [], settledTo, rules.MonthlyMinutes, rules.DailyMinutes);
        }
        months[(person.Id, first)] = figures;
        return figures;
    }

    /// <summary>The person's finished months that count, oldest first, up to the month before <paramref name="before"/>.</summary>
    private IEnumerable<MonthFigures> Finished(Guid person, LocalDate? before = null)
    {
        if (!people.TryGetValue(person, out var counted)) yield break;
        var end = MonthSettlement.FirstOf(Today);
        if (before is { } day && MonthSettlement.FirstOf(day) < end) end = MonthSettlement.FirstOf(day);
        for (var month = counted.FirstMonth; month < end; month = month.PlusMonths(1))
        {
            if (FiguresOf(counted, month) is { } figures) yield return figures;
        }
    }

    private IEnumerable<BalanceEntry> LinesOf(Guid person, BalanceAccount account) =>
        (lines.GetValueOrDefault(person) ?? []).Where(l => l.Account == account);

    /// <summary>
    /// The hours account in minutes: the opening balance, corrections and the results of finished months. With
    /// <paramref name="before"/> (a first of month), only what is dated before it.
    /// </summary>
    public int Minutes(Guid person, LocalDate? before = null) =>
        (int)LinesOf(person, BalanceAccount.Minutes).Where(l => before is null || l.Date < before).Sum(l => l.Amount)
        + Finished(person, before).Sum(f => f.ResultMinutes);

    /// <summary>The opening balance of the hours account, in minutes.</summary>
    public int OpeningMinutes(Guid person) =>
        (int)LinesOf(person, BalanceAccount.Minutes).Where(l => l.Kind == BalanceKind.Opening).Sum(l => l.Amount);

    /// <summary>What the year added to the hours account: its finished months and the corrections dated in it.</summary>
    public int MinutesInYear(Guid person, int year) =>
        (int)LinesOf(person, BalanceAccount.Minutes).Where(l => l.Kind != BalanceKind.Opening && l.Date.Year == year).Sum(l => l.Amount)
        + Finished(person).Where(f => f.Month.Year == year).Sum(f => f.ResultMinutes);

    /// <summary>
    /// The vacation days that working days without any entry took in finished months: all of them, or only those of
    /// months before <paramref name="before"/>.
    /// </summary>
    public decimal UnrecordedDays(Guid person, LocalDate? before = null) => Finished(person, before).Sum(f => f.UnrecordedDays);

    /// <summary>The same for the finished months of one year.</summary>
    public decimal UnrecordedDaysIn(Guid person, int year) => Finished(person).Where(f => f.Month.Year == year).Sum(f => f.UnrecordedDays);

    /// <summary>The vacation days account: every line, less the days without entries of finished months.</summary>
    public decimal DaysLeft(Guid person) => LinesOf(person, BalanceAccount.Days).Sum(l => l.Amount) - UnrecordedDays(person);
}
