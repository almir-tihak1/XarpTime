using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Settlement;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Settlement;

/// <summary>
/// One month of a person. Minutes for time, days for days. <paramref name="Result"/> = worked + recognized − norm.
/// <paramref name="BalanceAfter"/> is the hours account after the month, only for closed months.
/// </summary>
public record MonthView(
    LocalDate Month, MonthState State, LocalDate From, LocalDate To, int Workdays,
    int Norm, int Worked, int Recognized, int Result,
    decimal Vacation, decimal Sick, decimal PaidLeave, decimal Unpaid, decimal Unrecorded, List<LocalDate> UnrecordedDates,
    int? BalanceAfter, string? ClosedBy, Instant? ClosedAt);

/// <summary>
/// The person's hours account. <paramref name="Balance"/> is every line: the opening balance, closed months and
/// corrections. <paramref name="YearResult"/> is what the closed months of the year added. Open months are shown as
/// they stand now and count only once an admin closes them.
/// </summary>
public record HoursAccount(
    int Year, int FirstYear, LocalDate CountedFrom, int Balance, int Opening, int YearResult, LocalDate? ClosedThrough,
    List<MonthView> Months);

public record TeamMonth(LocalDate Month, MonthState State, int Result);

public record TeamHoursPerson(Guid Id, string Name, bool IsMe, bool IsActive, int Balance, int YearResult, List<TeamMonth> Months);

/// <summary>Everyone's months of a year, for admins. <paramref name="Months"/> are the columns.</summary>
public record TeamHours(int Year, List<LocalDate> Months, List<TeamHoursPerson> People);

/// <summary>The hours account ("extra hours"): a person's own, and for admins everyone's.</summary>
public static class ExtraEndpoints
{
    public static void MapExtra(this IEndpointRouteBuilder app)
    {
        app.MapGroup("/api/extra").WithTags("Settlement").RequireAuthorization(Policies.Employee).MapGet("/", Mine);
        app.MapGroup("/api/admin/extra").WithTags("Settlement").RequireAuthorization(Policies.Admin).MapGet("/", Team);
    }

    private static async Task<Results<Ok<HoursAccount>, ValidationProblem>> Mine(
        int? year, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var today = WorkCalendar.DayOf(now);
        var chosen = year ?? today.Year;
        if (chosen < 2000 || chosen > today.Year) return ApiProblem.Invalid("year", "invalid");

        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == principal.UserId(), cancel);
        var person = (await CountedPerson.OfAsync(db, [user], cancel))[0];
        var book = await SettlementBook.LoadAsync(db, [person], new LocalDate(chosen, 1, 1), new LocalDate(chosen, 12, 31), now, cancel);
        var names = await ClosersAsync(db, book, [person], MonthsOf(chosen, today), cancel);

        var months = MonthsOf(chosen, today)
            .Select(month => (month, figures: book.FiguresOf(person, month)))
            .Where(m => m.figures is not null)
            .Select(m => ViewOf(book, person, m.month, m.figures!, names))
            .ToList();
        return TypedResults.Ok(new HoursAccount(
            chosen, person.Start.Year, person.Start, book.Minutes(person.Id), book.OpeningMinutes(person.Id),
            book.MinutesInYear(person.Id, chosen), book.ClosedThrough(person.Id), months));
    }

    private static async Task<Results<Ok<TeamHours>, ValidationProblem>> Team(
        int? year, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var today = WorkCalendar.DayOf(now);
        var chosen = year ?? today.Year;
        if (chosen < 2000 || chosen > today.Year) return ApiProblem.Invalid("year", "invalid");

        var (first, last) = (new LocalDate(chosen, 1, 1), new LocalDate(chosen, 12, 31));
        var users = await db.Users.AsNoTracking()
            .Where(u => u.EmployedFrom <= last && (u.EmployedTo == null || u.EmployedTo >= first)).ToListAsync(cancel);
        var people = await CountedPerson.OfAsync(db, users, cancel);
        var book = await SettlementBook.LoadAsync(db, people, first, last, now, cancel);
        var months = MonthsOf(chosen, today);
        var me = principal.UserId();

        var rows = people
            .Select(p => new TeamHoursPerson(
                p.Id, p.User.DisplayName, p.Id == me, p.User.IsActive, book.Minutes(p.Id), book.MinutesInYear(p.Id, chosen),
                months.Select(m => (m, figures: book.FiguresOf(p, m)))
                    .Where(m => m.figures is not null)
                    .Select(m => new TeamMonth(m.m, book.StateOf(p.Id, m.m), m.figures!.ResultMinutes)).ToList()))
            .OrderByDescending(r => r.IsMe).ThenByDescending(r => r.IsActive).ThenBy(r => r.Name)
            .ToList();
        return TypedResults.Ok(new TeamHours(chosen, months, rows));
    }

    /// <summary>The first days of the year's months, up to the current month.</summary>
    internal static List<LocalDate> MonthsOf(int year, LocalDate today)
    {
        var months = new List<LocalDate>();
        for (var month = new LocalDate(year, 1, 1); month.Year == year && month <= today; month = month.PlusMonths(1)) months.Add(month);
        return months;
    }

    internal static MonthView ViewOf(SettlementBook book, CountedPerson person, LocalDate month, MonthFigures f, IReadOnlyDictionary<Guid, string> names)
    {
        var closing = book.ClosingOf(person.Id, month);
        return new MonthView(
            f.Month, book.StateOf(person.Id, month), f.From, f.To, f.Workdays,
            f.NormMinutes, f.WorkedMinutes, f.RecognizedMinutes, f.ResultMinutes,
            f.VacationDays, f.SickDays, f.PaidLeaveDays, f.UnpaidDays, f.UnrecordedDays, [.. f.UnrecordedDates],
            closing is null ? null : book.Minutes(person.Id, before: month.PlusMonths(1)),
            closing is null ? null : names.GetValueOrDefault(closing.ClosedBy),
            closing?.ClosedAt);
    }

    /// <summary>The names of the admins who closed the months shown.</summary>
    internal static async Task<Dictionary<Guid, string>> ClosersAsync(
        AppDbContext db, SettlementBook book, IEnumerable<CountedPerson> people, IEnumerable<LocalDate> months, CancellationToken cancel)
    {
        var monthList = months.ToList();
        var ids = people.SelectMany(p => monthList.Select(m => book.ClosingOf(p.Id, m)?.ClosedBy)).OfType<Guid>().Distinct().ToList();
        return await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
    }
}
