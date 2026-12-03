using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Data;
using XarpTime.Core.Absences;
using XarpTime.Core.Balances;
using XarpTime.Core.Settlement;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Settlement;

/// <summary>Closed: on the accounts. Waiting: over, but not closed yet. Running: the current month.</summary>
public enum MonthState
{
    Running,
    Waiting,
    Closed,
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

    public static async Task<List<CountedPerson>> OfAsync(AppDbContext db, IReadOnlyCollection<User> users, CancellationToken cancel)
    {
        var ids = users.Select(u => u.Id).ToList();
        var openings = await db.BalanceEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && e.Kind == BalanceKind.Opening)
            .GroupBy(e => e.UserId).Select(g => new { g.Key, First = g.Min(e => e.Date) })
            .ToDictionaryAsync(o => o.Key, o => o.First, cancel);
        return users.Select(u => new CountedPerson(
            u, openings.TryGetValue(u.Id, out var opening) && opening > u.EmployedFrom ? opening : u.EmployedFrom)).ToList();
    }
}

/// <summary>
/// Everything needed to work out months for some people, loaded once: their time in a period, their absences there,
/// all their closed months and all their account lines. Open months are worked out from the time; closed months
/// come from what was closed.
/// </summary>
public sealed class SettlementBook
{
    private readonly Dictionary<Guid, List<TimeEntry>> entries;
    private readonly Dictionary<Guid, Dictionary<LocalDate, int>> worked;
    private readonly Dictionary<Guid, List<Absence>> absences;
    private readonly Dictionary<Guid, List<MonthClosing>> closings;
    private readonly Dictionary<Guid, List<BalanceEntry>> lines;

    private SettlementBook(
        LocalDate today, Dictionary<Guid, List<TimeEntry>> entries, Dictionary<Guid, Dictionary<LocalDate, int>> worked,
        Dictionary<Guid, List<Absence>> absences, Dictionary<Guid, List<MonthClosing>> closings, Dictionary<Guid, List<BalanceEntry>> lines)
    {
        Today = today;
        this.entries = entries;
        this.worked = worked;
        this.absences = absences;
        this.closings = closings;
        this.lines = lines;
    }

    public LocalDate Today { get; }

    /// <summary>Loads the people's time and absences from <paramref name="from"/> to <paramref name="to"/> (whole months).</summary>
    public static async Task<SettlementBook> LoadAsync(
        AppDbContext db, IReadOnlyCollection<CountedPerson> people, LocalDate from, LocalDate to, Instant now, CancellationToken cancel)
    {
        var ids = people.Select(p => p.Id).ToList();
        var bounds = WorkCalendar.BoundsOf(from, to);
        var timeEntries = await db.TimeEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && e.StartedAt < bounds.End && (e.EndedAt == null || e.EndedAt > bounds.Start))
            .ToListAsync(cancel);
        // Waiting requests too: a month with an open request cannot be closed yet.
        var activeAbsences = await db.Absences.AsNoTracking()
            .Where(a => ids.Contains(a.UserId) && a.FirstDay <= to && a.LastDay >= from
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .ToListAsync(cancel);
        var closed = await db.MonthClosings.AsNoTracking().Where(c => ids.Contains(c.UserId) && c.ReopenedAt == null).ToListAsync(cancel);
        var accountLines = await db.BalanceEntries.AsNoTracking().Where(e => ids.Contains(e.UserId)).ToListAsync(cancel);

        var byPerson = timeEntries.GroupBy(e => e.UserId).ToDictionary(g => g.Key, g => g.ToList());
        return new SettlementBook(
            WorkCalendar.DayOf(now),
            byPerson,
            ids.ToDictionary(id => id, id => WorkTime.MinutesByDay(byPerson.GetValueOrDefault(id) ?? [], from, to, now)),
            activeAbsences.GroupBy(a => a.UserId).ToDictionary(g => g.Key, g => g.ToList()),
            closed.GroupBy(c => c.UserId).ToDictionary(g => g.Key, g => g.OrderBy(c => c.Month).ToList()),
            accountLines.GroupBy(e => e.UserId).ToDictionary(g => g.Key, g => g.ToList()));
    }

    public MonthClosing? ClosingOf(Guid person, LocalDate month) =>
        closings.GetValueOrDefault(person)?.FirstOrDefault(c => c.Month == MonthSettlement.FirstOf(month));

    /// <summary>The last day of the last closed month. Months close in order, so every day up to it is closed.</summary>
    public LocalDate? ClosedThrough(Guid person) =>
        closings.GetValueOrDefault(person) is { Count: > 0 } closed ? MonthSettlement.LastOf(closed[^1].Month) : null;

    public MonthState StateOf(Guid person, LocalDate month) =>
        ClosingOf(person, month) is not null ? MonthState.Closed
        : MonthSettlement.LastOf(month) < Today ? MonthState.Waiting
        : MonthState.Running;

    /// <summary>
    /// The month's figures: as closed, or worked out from the time now. Null when no day of the month counts for the
    /// person or the month has not started. In the running month, days without time count only up to yesterday.
    /// </summary>
    public MonthFigures? FiguresOf(CountedPerson person, LocalDate month)
    {
        if (ClosingOf(person.Id, month) is { } closing) return closing.ToFigures();
        if (MonthSettlement.FirstOf(month) > Today || person.DaysIn(month) is not { } days) return null;
        var settledTo = MonthSettlement.LastOf(month) < Today ? MonthSettlement.LastOf(month) : Today.PlusDays(-1);
        return MonthSettlement.Calculate(
            month, days.From, days.To, worked.GetValueOrDefault(person.Id) ?? new Dictionary<LocalDate, int>(),
            absences.GetValueOrDefault(person.Id) ?? [], settledTo);
    }

    /// <summary>The earliest month before <paramref name="month"/> that counts for the person and is not closed.</summary>
    public LocalDate? EarlierOpen(CountedPerson person, LocalDate month)
    {
        for (var m = person.FirstMonth; m < MonthSettlement.FirstOf(month); m = m.PlusMonths(1))
        {
            if (person.DaysIn(m) is not null && ClosingOf(person.Id, m) is null) return m;
        }
        return null;
    }

    /// <summary>A timer or break still running that began in or before the month.</summary>
    public bool HasRunningTime(Guid person, LocalDate month)
    {
        var end = WorkCalendar.BoundsOf(MonthSettlement.LastOf(month)).End;
        return (entries.GetValueOrDefault(person) ?? []).Any(e => e.IsRunning && e.StartedAt < end);
    }

    /// <summary>A request or a cancellation in the month that an admin has not decided yet.</summary>
    public bool HasOpenRequests(Guid person, LocalDate month) =>
        (absences.GetValueOrDefault(person) ?? []).Any(a =>
            a.Status is AbsenceStatus.Pending or AbsenceStatus.CancelRequested
            && a.FirstDay <= MonthSettlement.LastOf(month) && a.LastDay >= MonthSettlement.FirstOf(month));

    /// <summary>The hours account in minutes: every line, or only those dated before <paramref name="before"/>.</summary>
    public int Minutes(Guid person, LocalDate? before = null) =>
        (int)(lines.GetValueOrDefault(person) ?? [])
            .Where(l => l.Account == BalanceAccount.Minutes && (before is null || l.Date < before)).Sum(l => l.Amount);

    /// <summary>The opening balance of the hours account, in minutes.</summary>
    public int OpeningMinutes(Guid person) =>
        (int)(lines.GetValueOrDefault(person) ?? []).Where(l => l.Account == BalanceAccount.Minutes && l.Kind == BalanceKind.Opening).Sum(l => l.Amount);

    /// <summary>Month results and corrections on the hours account dated in the year, in minutes.</summary>
    public int MinutesInYear(Guid person, int year) =>
        (int)(lines.GetValueOrDefault(person) ?? [])
            .Where(l => l.Account == BalanceAccount.Minutes && l.Kind != BalanceKind.Opening && l.Date.Year == year).Sum(l => l.Amount);

    /// <summary>
    /// The lines a closed month puts on the accounts (<paramref name="sign"/> +1), or takes back when it is reopened
    /// (−1): the result on the hours account, and one vacation day for each working day without any entry.
    /// </summary>
    public static IEnumerable<BalanceEntry> LinesOf(MonthClosing closing, int sign, Guid actor, Instant now, string? note = null)
    {
        yield return new BalanceEntry
        {
            UserId = closing.UserId, Account = BalanceAccount.Minutes, Kind = BalanceKind.Month, Date = closing.Month,
            Amount = sign * closing.ResultMinutes, MonthClosingId = closing.Id, Note = note, CreatedAt = now, CreatedBy = actor,
        };
        if (closing.UnrecordedDays == 0) yield break;
        yield return new BalanceEntry
        {
            UserId = closing.UserId, Account = BalanceAccount.Days, Kind = BalanceKind.Month, Date = closing.Month,
            Amount = -sign * closing.UnrecordedDays, MonthClosingId = closing.Id, Note = note, CreatedAt = now, CreatedBy = actor,
        };
    }

    /// <summary>The last closed day of each person: every day up to it is in a closed month.</summary>
    public static async Task<Dictionary<Guid, LocalDate>> ClosedThroughAsync(AppDbContext db, IReadOnlyCollection<Guid> people, CancellationToken cancel)
    {
        var latest = await db.MonthClosings.AsNoTracking()
            .Where(c => people.Contains(c.UserId) && c.ReopenedAt == null)
            .GroupBy(c => c.UserId).Select(g => new { g.Key, Month = g.Max(c => c.Month) })
            .ToListAsync(cancel);
        return latest.ToDictionary(l => l.Key, l => MonthSettlement.LastOf(l.Month));
    }

    public static async Task<LocalDate?> ClosedThroughAsync(AppDbContext db, Guid person, CancellationToken cancel) =>
        (await ClosedThroughAsync(db, [person], cancel)).TryGetValue(person, out var day) ? day : null;
}
