using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Absences;
using XarpTime.Core.Settlement;
using XarpTime.Core.Time;

namespace XarpTime.Api.Features.Settlement;

/// <summary>
/// Closed: on the accounts. Ready: can be closed. Blocked: something must happen first (see the blocker).
/// BeforeStart: the month lies before the person's opening balance and is never counted.
/// </summary>
public enum CloseState
{
    Closed,
    Ready,
    Blocked,
    BeforeStart,
}

/// <summary>An earlier closing of the same month that was reopened, with the reason.</summary>
public record Reopening(Instant ClosedAt, Instant ReopenedAt, string ReopenedBy, string Reason, int Result, decimal Unrecorded);

/// <summary>
/// One person in a month. <paramref name="Blocker"/>: monthNotOver, earlierOpen (then <paramref name="WaitsFor"/> is
/// that month), timerRunning or openRequests. <paramref name="Balance"/> and <paramref name="DaysLeft"/> are the hours
/// account (minutes) and vacation days once the month is on the accounts; unknown while an earlier month is open.
/// </summary>
public record MonthPerson(
    Guid Id, string Name, bool IsActive, CloseState State, string? Blocker, LocalDate? WaitsFor, MonthView? Figures,
    int? Balance, decimal? DaysLeft, bool CanReopen, uint? Version, List<Reopening> Reopenings);

public record MonthOverview(LocalDate Month, bool IsOver, List<MonthPerson> People);

public record CloseRequest(List<Guid> People);

/// <summary>A person whose month was not closed, and why (the same codes as a blocker, or alreadyClosed).</summary>
public record Refusal(Guid PersonId, string Code);

public record CloseResult(MonthOverview Overview, List<Refusal> Refused);

/// <summary><paramref name="Version"/> is the version of the closing the admin saw. The reason is required.</summary>
public record ReopenRequest(Guid PersonId, uint Version, string? Reason);

/// <summary>
/// Closing months, for admins. Closing puts the month's result on the hours account and one vacation day for each
/// working day without any entry; after that, time and absences in the month cannot change. Months close in order,
/// and reopen from the last one back, with a reason. Every closing and reopening is in the history.
/// </summary>
public static class MonthEndpoints
{
    public static void MapMonths(this IEndpointRouteBuilder app)
    {
        var months = app.MapGroup("/api/admin/months").WithTags("Settlement").RequireAuthorization(Policies.Admin);
        months.MapGet("/", Overview);
        months.MapPost("/{month}/close", Close);
        months.MapPost("/{month}/reopen", Reopen);
    }

    /// <summary>A month as yyyy-MM. Without one: the oldest month someone still has to close, or else last month.</summary>
    private static async Task<Results<Ok<MonthOverview>, ValidationProblem>> Overview(
        string? month, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        LocalDate chosen;
        if (month is null) chosen = await DefaultMonthAsync(db, WorkCalendar.DayOf(now), cancel);
        else if (ParseMonth(month) is { } parsed) chosen = parsed;
        else return ApiProblem.Invalid("month", "invalid");
        return TypedResults.Ok(await OverviewAsync(db, chosen, now, cancel));
    }

    /// <summary>Closes the month for each person given, each on its own. Who could not be closed is in the answer.</summary>
    private static async Task<Results<Ok<CloseResult>, ValidationProblem>> Close(
        string month, CloseRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (ParseMonth(month) is not { } first) return ApiProblem.Invalid("month", "invalid");
        if (request.People is not { Count: > 0 }) return ApiProblem.Invalid("people", "required");

        var admin = principal.UserId();
        var refused = new List<Refusal>();
        foreach (var person in request.People.Distinct())
        {
            if (await CloseOneAsync(db, clock, admin, person, first, cancel) is { } code) refused.Add(new Refusal(person, code));
        }
        return TypedResults.Ok(new CloseResult(await OverviewAsync(db, first, clock.GetCurrentInstant(), cancel), refused));
    }

    private static async Task<Results<Ok<MonthOverview>, NotFound, ValidationProblem, ProblemHttpResult>> Reopen(
        string month, ReopenRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (ParseMonth(month) is not { } first) return ApiProblem.Invalid("month", "invalid");
        var reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        if (reason is null) return ApiProblem.Invalid("reason", "required");
        if (reason.Length > MonthClosing.ReasonMax) return ApiProblem.Invalid("reason", "tooLong");

        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancel);
            await HoldAsync(db, request.PersonId, cancel);
            var closing = await db.MonthClosings.FirstOrDefaultAsync(
                c => c.UserId == request.PersonId && c.Month == first && c.ReopenedAt == null, cancel);
            if (closing is null) return TypedResults.NotFound();
            if (closing.Version != request.Version) return ApiProblem.Conflict("changedMeanwhile");
            if (await db.MonthClosings.AnyAsync(c => c.UserId == request.PersonId && c.ReopenedAt == null && c.Month > first, cancel))
                return ApiProblem.Conflict("laterClosed");

            var before = Snapshot(closing);
            closing.ReopenedAt = now;
            closing.ReopenedBy = admin;
            closing.ReopenReason = reason;
            db.Entry(closing).Property(c => c.Version).OriginalValue = request.Version;
            db.BalanceEntries.AddRange(SettlementBook.LinesOf(closing, -1, admin, now, "reopened"));
            db.Record(clock, admin, "month", closing.Id, "reopened", before, null, request.PersonId, reason);
            await db.SaveChangesAsync(cancel);
            await transaction.CommitAsync(cancel);
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        finally
        {
            db.ChangeTracker.Clear();
        }
        return TypedResults.Ok(await OverviewAsync(db, first, now, cancel));
    }

    /// <summary>
    /// Closes one person's month in its own transaction, holding the person meanwhile so no time or absence of
    /// theirs changes between working out the month and closing it. Null when closed, else the reason it was not.
    /// </summary>
    private static async Task<string?> CloseOneAsync(AppDbContext db, IClock clock, Guid admin, Guid personId, LocalDate month, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        if (MonthSettlement.LastOf(month) >= WorkCalendar.DayOf(now)) return "monthNotOver";
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancel);
            await HoldAsync(db, personId, cancel);
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == personId, cancel);
            if (user is null) return "notFound";
            var person = (await CountedPerson.OfAsync(db, [user], cancel))[0];
            if (person.DaysIn(month) is null) return month < person.FirstMonth ? "beforeStart" : "notEmployed";

            var book = await SettlementBook.LoadAsync(db, [person], month, MonthSettlement.LastOf(month), now, cancel);
            if (book.ClosingOf(person.Id, month) is not null) return "alreadyClosed";
            if (book.EarlierOpen(person, month) is not null) return "earlierOpen";
            if (book.HasRunningTime(person.Id, month)) return "timerRunning";
            if (book.HasOpenRequests(person.Id, month)) return "openRequests";

            var closing = MonthClosing.Of(book.FiguresOf(person, month)!, person.Id, admin, now);
            db.MonthClosings.Add(closing);
            db.BalanceEntries.AddRange(SettlementBook.LinesOf(closing, +1, admin, now));
            db.Record(clock, admin, "month", closing.Id, "closed", null, Snapshot(closing), person.Id);
            await db.SaveChangesAsync(cancel);
            await transaction.CommitAsync(cancel);
            return null;
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return "alreadyClosed";
        }
        finally
        {
            db.ChangeTracker.Clear();
        }
    }

    /// <summary>
    /// Locks the person's row until the transaction ends. The triggers on time and absences take a share lock on the
    /// same row, so their changes wait for a closing under way and then see it.
    /// </summary>
    private static Task HoldAsync(AppDbContext db, Guid person, CancellationToken cancel) =>
        db.Database.ExecuteSqlInterpolatedAsync($"select 1 from users where id = {person} for no key update", cancel);

    internal static async Task<MonthOverview> OverviewAsync(AppDbContext db, LocalDate month, Instant now, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(now);
        var (first, last) = (MonthSettlement.FirstOf(month), MonthSettlement.LastOf(month));
        var users = await db.Users.AsNoTracking()
            .Where(u => u.EmployedFrom <= last && (u.EmployedTo == null || u.EmployedTo >= first))
            .OrderBy(u => u.DisplayName).ToListAsync(cancel);
        var people = await CountedPerson.OfAsync(db, users, cancel);
        var book = await SettlementBook.LoadAsync(db, people, first, last, now, cancel);
        var daysLeft = await VacationBalance.LeftAsync(db, users, today.Year, now, cancel);
        var ids = users.Select(u => u.Id).ToList();
        var reopened = await db.MonthClosings.AsNoTracking()
            .Where(c => ids.Contains(c.UserId) && c.Month == first && c.ReopenedAt != null)
            .OrderBy(c => c.ReopenedAt).ToListAsync(cancel);
        var adminIds = reopened.Select(c => c.ReopenedBy!.Value).Concat(people.Select(p => book.ClosingOf(p.Id, first)?.ClosedBy).OfType<Guid>()).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => adminIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);

        var rows = people.Select(person =>
        {
            var history = reopened.Where(c => c.UserId == person.Id)
                .Select(c => new Reopening(c.ClosedAt, c.ReopenedAt!.Value, names.GetValueOrDefault(c.ReopenedBy!.Value, ""), c.ReopenReason!, c.ResultMinutes, c.UnrecordedDays))
                .ToList();
            var figures = book.FiguresOf(person, first);
            if (person.DaysIn(first) is null || figures is null)
            {
                return new MonthPerson(person.Id, person.User.DisplayName, person.User.IsActive, CloseState.BeforeStart, null, null, null, null, null, false, null, history);
            }

            var view = ExtraEndpoints.ViewOf(book, person, first, figures, names);
            var left = daysLeft.GetValueOrDefault(person.Id);
            if (book.ClosingOf(person.Id, first) is { } closing)
            {
                return new MonthPerson(
                    person.Id, person.User.DisplayName, person.User.IsActive, CloseState.Closed, null, null, view,
                    book.Minutes(person.Id, before: first.PlusMonths(1)), left,
                    CanReopen: book.ClosedThrough(person.Id) == last, closing.Version, history);
            }

            var waitsFor = book.EarlierOpen(person, first);
            var blocker = last >= today ? "monthNotOver"
                : waitsFor is not null ? "earlierOpen"
                : book.HasRunningTime(person.Id, first) ? "timerRunning"
                : book.HasOpenRequests(person.Id, first) ? "openRequests"
                : null;
            var known = waitsFor is null;
            return new MonthPerson(
                person.Id, person.User.DisplayName, person.User.IsActive, blocker is null ? CloseState.Ready : CloseState.Blocked,
                blocker, waitsFor, view,
                known ? book.Minutes(person.Id) + figures.ResultMinutes : null,
                known ? left - figures.UnrecordedDays : null,
                false, null, history);
        }).ToList();

        return new MonthOverview(first, last < today, rows);
    }

    /// <summary>The oldest month that someone employed then still has to close; when all is closed, last month.</summary>
    private static async Task<LocalDate> DefaultMonthAsync(AppDbContext db, LocalDate today, CancellationToken cancel)
    {
        var thisMonth = MonthSettlement.FirstOf(today);
        var users = await db.Users.AsNoTracking().ToListAsync(cancel);
        var people = await CountedPerson.OfAsync(db, users, cancel);
        var latest = await db.MonthClosings.AsNoTracking().Where(c => c.ReopenedAt == null)
            .GroupBy(c => c.UserId).Select(g => new { g.Key, Month = g.Max(c => c.Month) })
            .ToDictionaryAsync(l => l.Key, l => l.Month, cancel);

        LocalDate? oldest = null;
        foreach (var person in people)
        {
            var next = latest.TryGetValue(person.Id, out var closed) ? closed.PlusMonths(1) : person.FirstMonth;
            if (next >= thisMonth || person.DaysIn(next) is null) continue;
            if (oldest is null || next < oldest) oldest = next;
        }
        return oldest ?? thisMonth.PlusMonths(-1);
    }

    private static LocalDate? ParseMonth(string text) =>
        YearMonthPattern.Iso.Parse(text) is { Success: true } parsed && parsed.Value.Year is >= 2000 and <= 2100
            ? parsed.Value.OnDayOfMonth(1)
            : null;

    private static object Snapshot(MonthClosing c) => new
    {
        c.Month, c.CountedFrom, c.CountedTo, c.Workdays, c.NormMinutes, c.WorkedMinutes, c.RecognizedMinutes, c.ResultMinutes,
        c.VacationDays, c.SickDays, c.PaidLeaveDays, c.UnpaidDays, c.UnrecordedDays, c.UnrecordedDates,
    };
}
