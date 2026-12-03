using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Data;
using XarpTime.Core.Absences;
using XarpTime.Core.Balances;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Absences;

/// <summary>
/// A person's vacation days this year. <paramref name="Left"/> is what stays once every approved vacation is taken,
/// and may be below zero. <paramref name="Taken"/> and <paramref name="Planned"/> are approved vacation days before
/// today (this year) and from today on; <paramref name="Requested"/> waits for an admin. <paramref name="Unrecorded"/>
/// are the days off without any entry that closed months of this year took.
/// </summary>
public record DaysBalance(
    int Year, decimal Left, decimal CarriedOver, decimal Allowance, decimal Taken, decimal Planned, decimal Requested, decimal Unrecorded);

/// <summary>The vacation days account: the yearly days, approved vacations and closed months.</summary>
public static class VacationBalance
{
    /// <summary>
    /// Adds the yearly vacation days the person does not have yet, on 1 January of every year from the year they
    /// started to <paramref name="upToYear"/>. An opening balance holds everything up to its day, so yearly days come
    /// only from the next 1 January on. A unique index keeps two requests at the same moment from adding them twice.
    /// </summary>
    public static async Task AddYearlyDaysAsync(AppDbContext db, User user, int upToYear, Instant now, CancellationToken cancel)
    {
        var (first, last) = YearsOf(user);
        last = Math.Min(last, upToYear);
        if (last < first) return;

        var have = (await db.BalanceEntries.AsNoTracking()
            .Where(e => e.UserId == user.Id && e.Account == BalanceAccount.Days && e.Kind == BalanceKind.Yearly)
            .Select(e => e.Date).ToListAsync(cancel)).Select(d => d.Year).ToHashSet();
        for (var year = first; year <= last; year++)
        {
            if (have.Contains(year)) continue;
            var date = new LocalDate(year, 1, 1);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                insert into balance_entries (user_id, account, kind, date, amount, created_at)
                values ({user.Id}, 'Days', 'Yearly', {date}, {user.VacationDaysPerYear}, {now})
                on conflict do nothing
                """, cancel);
        }
    }

    /// <summary>
    /// The years that get yearly days: from the year the person started, or from the opening balance on (its own
    /// year only when it is dated 1 January, otherwise the next one), to the year they leave.
    /// </summary>
    public static (int First, int Last) YearsOf(User user)
    {
        var first = user.EmployedFrom.Year;
        if (user.OpeningDate is { } day) first = Math.Max(first, day is { Month: 1, Day: 1 } ? day.Year : day.Year + 1);
        return (first, user.EmployedTo?.Year ?? int.MaxValue);
    }

    /// <summary>The note on corrections that take back yearly days of a year the person no longer gets, or give them again.</summary>
    public const string YearlyNote = "yearlyDays";

    /// <summary>
    /// After a change of the first day of work, the last day or the opening balance: yearly days already added for a
    /// year that no longer gets them are taken back with a correction, and given again if the year gets them once more.
    /// Lines are never changed or deleted, so a change always leaves its trace. Saved with the change that caused it.
    /// </summary>
    public static async Task AlignYearlyDaysAsync(AppDbContext db, User user, Guid actor, Instant now, CancellationToken cancel)
    {
        var (first, last) = YearsOf(user);
        var lines = await db.BalanceEntries.AsNoTracking()
            .Where(e => e.UserId == user.Id && e.Account == BalanceAccount.Days
                && (e.Kind == BalanceKind.Yearly || (e.Kind == BalanceKind.Correction && e.Note == YearlyNote)))
            .ToListAsync(cancel);
        foreach (var yearly in lines.Where(l => l.Kind == BalanceKind.Yearly))
        {
            var standing = lines.Where(l => l.Date == yearly.Date).Sum(l => l.Amount);
            var wanted = yearly.Date.Year >= first && yearly.Date.Year <= last ? yearly.Amount : 0;
            if (standing == wanted) continue;
            db.BalanceEntries.Add(new BalanceEntry
            {
                UserId = user.Id, Account = BalanceAccount.Days, Kind = BalanceKind.Correction, Date = yearly.Date,
                Amount = wanted - standing, Note = YearlyNote, CreatedAt = now, CreatedBy = actor,
            });
        }
    }

    public static async Task<DaysBalance> OfAsync(AppDbContext db, User user, LocalDate today, Instant now, CancellationToken cancel)
    {
        await AddYearlyDaysAsync(db, user, today.Year, now, cancel);
        var lines = await db.BalanceEntries.AsNoTracking()
            .Where(e => e.UserId == user.Id && e.Account == BalanceAccount.Days)
            .Select(e => new { e.Kind, e.Date, e.Amount }).ToListAsync(cancel);
        var vacations = await db.Absences.AsNoTracking()
            .Where(a => a.UserId == user.Id && a.Kind == AbsenceKind.Vacation
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .ToListAsync(cancel);

        var yearStart = new LocalDate(today.Year, 1, 1);
        var approved = vacations.Where(a => a.IsApproved).ToList();
        return new DaysBalance(
            today.Year,
            Left: lines.Sum(l => l.Amount),
            CarriedOver: lines.Where(l => l.Date < yearStart).Sum(l => l.Amount),
            Allowance: lines.Where(l => l.Kind == BalanceKind.Yearly && l.Date.Year == today.Year).Sum(l => l.Amount),
            Taken: approved.Sum(a => a.DaysIn(yearStart, today.PlusDays(-1))),
            Planned: approved.Sum(a => a.DaysIn(today, a.LastDay)),
            Requested: vacations.Where(a => a.Status == AbsenceStatus.Pending).Sum(a => a.Days),
            Unrecorded: -lines.Where(l => l.Kind == BalanceKind.Month && l.Date.Year == today.Year).Sum(l => l.Amount));
    }

    /// <summary>Days left for each person, as in <see cref="DaysBalance.Left"/>.</summary>
    public static async Task<Dictionary<Guid, decimal>> LeftAsync(AppDbContext db, IEnumerable<User> users, int year, Instant now, CancellationToken cancel)
    {
        var people = users.ToList();
        foreach (var user in people) await AddYearlyDaysAsync(db, user, year, now, cancel);
        var ids = people.Select(u => u.Id).ToList();
        var sums = await db.BalanceEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && e.Account == BalanceAccount.Days)
            .GroupBy(e => e.UserId).Select(g => new { g.Key, Sum = g.Sum(e => e.Amount) }).ToListAsync(cancel);
        return ids.ToDictionary(id => id, id => sums.FirstOrDefault(s => s.Key == id)?.Sum ?? 0);
    }

    /// <summary>
    /// The lines that take an approved vacation's days off (sign −1), or give them back (sign +1).
    /// One line per calendar year, so a vacation over New Year counts in each year for its own days.
    /// </summary>
    public static IEnumerable<BalanceEntry> VacationLines(Absence vacation, int sign, Guid actor, Instant now, string? note = null)
    {
        for (var year = vacation.FirstDay.Year; year <= vacation.LastDay.Year; year++)
        {
            var from = new LocalDate(year, 1, 1);
            var to = new LocalDate(year, 12, 31);
            var days = vacation.DaysIn(from, to);
            if (days == 0) continue;
            yield return new BalanceEntry
            {
                UserId = vacation.UserId,
                Account = BalanceAccount.Days,
                Kind = BalanceKind.Vacation,
                Date = vacation.FirstDay > from ? vacation.FirstDay : from,
                Amount = sign * days,
                AbsenceId = vacation.Id,
                Note = note,
                CreatedAt = now,
                CreatedBy = actor,
            };
        }
    }
}
