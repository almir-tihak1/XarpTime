using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Absences;
using XarpTime.Api.Features.Settlement;
using XarpTime.Core.Absences;
using XarpTime.Core.Audit;
using XarpTime.Core.Balances;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Admin;

/// <summary>
/// A person in the admin's list. <paramref name="Hours"/>: the hours account in minutes (opening balance, closed
/// months and corrections). <paramref name="DaysLeft"/>: vacation days left once approved vacation is taken.
/// </summary>
public record PersonRow(
    Guid Id, string Name, string Email, UserRole Role, bool IsActive, LocalDate EmployedFrom, LocalDate? EmployedTo,
    int Hours, decimal DaysLeft, bool IsMe);

/// <summary>A line on an account: minutes on the hours account, days on the vacation days account.</summary>
public record AccountLine(long Id, BalanceAccount Account, BalanceKind Kind, LocalDate Date, decimal Amount, string? Note, Instant CreatedAt, string? CreatedBy);

/// <summary>
/// A person with everything an admin can change. The accounts count from <paramref name="CountedFrom"/>: the first day
/// of work, or the opening balance day when that is later. Every day up to <paramref name="ClosedThrough"/> is closed.
/// <paramref name="HasSignedIn"/>: the person has signed in with Microsoft, so the account is linked.
/// </summary>
public record PersonView(
    Guid Id, string Name, string Email, UserRole Role, bool IsActive, string Language,
    LocalDate EmployedFrom, LocalDate? EmployedTo, decimal VacationDaysPerYear,
    LocalDate? OpeningDate, int OpeningMinutes, decimal OpeningDays, LocalDate CountedFrom,
    int Hours, decimal DaysLeft, LocalDate? ClosedThrough, bool HasSignedIn, bool IsMe, uint Version,
    List<AccountLine> Lines);

/// <summary>A new person. The opening balance is optional: without a day, the accounts count from the first day of work.</summary>
public record NewPersonRequest(
    string? Email, string? Name, UserRole Role, LocalDate EmployedFrom, LocalDate? EmployedTo, decimal VacationDaysPerYear,
    string? Language, LocalDate? OpeningDate, int OpeningMinutes, decimal OpeningDays);

/// <summary>A change to a person. <paramref name="Version"/> is the one the admin saw.</summary>
public record PersonChange(
    string? Email, string? Name, UserRole Role, bool IsActive, LocalDate EmployedFrom, LocalDate? EmployedTo,
    decimal VacationDaysPerYear, string? Language, uint Version);

/// <summary>
/// The opening balance: the hours account in minutes and the vacation days on <paramref name="Date"/>, before
/// anything the app counts. Without a day there is no opening balance.
/// </summary>
public record OpeningRequest(LocalDate? Date, int Minutes, decimal Days, uint Version, string? Reason);

/// <summary>A correction on an account: minutes on the hours account, days on the vacation days account. The reason is required.</summary>
public record CorrectionRequest(BalanceAccount Account, LocalDate Date, decimal Amount, string? Reason);

/// <summary>
/// People, for admins: add someone, change their details, role and employment, set the opening balance and correct
/// the accounts. Nobody is ever deleted; a person who leaves gets a last day and is switched off. Every change is in
/// the history.
/// </summary>
public static partial class PeopleEndpoints
{
    /// <summary>A million minutes, well over 16,000 hours: more is a typing mistake.</summary>
    public const int MinutesMax = 1_000_000;

    public const decimal DaysMax = 1000;

    public static void MapPeople(this IEndpointRouteBuilder app)
    {
        var people = app.MapGroup("/api/admin/people").WithTags("Admin").RequireAuthorization(Policies.Admin);
        people.MapGet("/", List);
        people.MapGet("/{id:guid}", Get);
        people.MapPost("/", Add);
        people.MapPut("/{id:guid}", Change);
        people.MapPut("/{id:guid}/opening", SetOpening);
        people.MapPost("/{id:guid}/corrections", Correct);
    }

    private static async Task<Ok<List<PersonRow>>> List(ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var users = await db.Users.AsNoTracking().ToListAsync(cancel);
        var left = await VacationBalance.LeftAsync(db, users, WorkCalendar.DayOf(now).Year, now, cancel);
        var hours = await db.BalanceEntries.AsNoTracking().Where(e => e.Account == BalanceAccount.Minutes)
            .GroupBy(e => e.UserId).Select(g => new { g.Key, Sum = g.Sum(e => e.Amount) })
            .ToDictionaryAsync(h => h.Key, h => (int)h.Sum, cancel);
        var me = principal.UserId();
        return TypedResults.Ok(users
            .Select(u => new PersonRow(
                u.Id, u.DisplayName, u.Email, u.Role, u.IsActive, u.EmployedFrom, u.EmployedTo,
                hours.GetValueOrDefault(u.Id), left[u.Id], u.Id == me))
            .OrderByDescending(p => p.IsActive).ThenBy(p => p.Name)
            .ToList());
    }

    private static async Task<Results<Ok<PersonView>, NotFound>> Get(
        Guid id, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, cancel);
        if (user is null) return TypedResults.NotFound();
        return TypedResults.Ok(await ViewAsync(db, user, principal.UserId(), clock.GetCurrentInstant(), cancel));
    }

    private static async Task<Results<Ok<PersonView>, ValidationProblem>> Add(
        NewPersonRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        if (Details(request.Email, request.Name, request.EmployedFrom, request.EmployedTo, request.VacationDaysPerYear, request.Language,
            out var email, out var name) is { } wrong) return wrong;
        if (request.OpeningDate is null && (request.OpeningMinutes != 0 || request.OpeningDays != 0)) return ApiProblem.Invalid("openingDate", "required");
        if (Amounts(request.OpeningMinutes, request.OpeningDays, "opening") is { } badAmount) return badAmount;
        if (request.OpeningDate is { } opening && request.EmployedTo is { } end && opening > end) return ApiProblem.Invalid("openingDate", "afterEmployment");

        var user = new User
        {
            Email = email, DisplayName = name, Role = request.Role, EmployedFrom = request.EmployedFrom, EmployedTo = request.EmployedTo,
            VacationDaysPerYear = request.VacationDaysPerYear, Language = request.Language ?? User.DefaultLanguage,
            OpeningDate = request.OpeningDate, CreatedAt = now,
        };
        db.Users.Add(user);
        if (request.OpeningDate is { } day) db.BalanceEntries.AddRange(OpeningLines(user.Id, day, request.OpeningMinutes, request.OpeningDays, admin, now, null));
        db.Record(clock, admin, "person", user.Id, "added", null, Snapshot(user, request.OpeningMinutes, request.OpeningDays), user.Id);

        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Invalid("email", "taken");
        }
        return TypedResults.Ok(await ViewAsync(db, user, admin, now, cancel));
    }

    private static async Task<Results<Ok<PersonView>, NotFound, ValidationProblem, ProblemHttpResult>> Change(
        Guid id, PersonChange request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == id, cancel);
        if (user is null) return TypedResults.NotFound();
        if (user.Version != request.Version) return ApiProblem.Conflict("changedMeanwhile");
        if (Details(request.Email, request.Name, request.EmployedFrom, request.EmployedTo, request.VacationDaysPerYear, request.Language,
            out var email, out var name) is { } wrong) return wrong;
        // An admin never takes away their own access, so there is always an admin who can sign in.
        if (id == admin && request.Role != UserRole.Admin) return ApiProblem.Invalid("role", "self");
        if (id == admin && !request.IsActive) return ApiProblem.Invalid("isActive", "self");
        if (user.OpeningDate is { } opening && request.EmployedTo is { } last && opening > last) return ApiProblem.Invalid("employedTo", "beforeOpening");
        if (await EmploymentProblemAsync(db, user, request.EmployedFrom, request.EmployedTo, now, cancel) is { } outside) return outside;

        var before = Snapshot(user);
        user.Email = email;
        user.DisplayName = name;
        user.Role = request.Role;
        user.IsActive = request.IsActive;
        user.EmployedFrom = request.EmployedFrom;
        user.EmployedTo = request.EmployedTo;
        user.VacationDaysPerYear = request.VacationDaysPerYear;
        user.Language = request.Language ?? user.Language;
        db.Entry(user).Property(u => u.Version).OriginalValue = request.Version;
        await VacationBalance.AlignYearlyDaysAsync(db, user, admin, now, cancel);
        db.Record(clock, admin, "person", user.Id, "changed", before, Snapshot(user), user.Id);

        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Invalid("email", "taken");
        }
        return TypedResults.Ok(await ViewAsync(db, user, admin, now, cancel));
    }

    /// <summary>
    /// Sets the opening balance. Lines are never changed: a new amount adds the difference, a new day takes the old
    /// opening back on its day and puts the new one on the new day. The day can move only while no month is closed
    /// for the person and no approved vacation lies before it, because those are already counted from the old day.
    /// </summary>
    private static async Task<Results<Ok<PersonView>, NotFound, ValidationProblem, ProblemHttpResult>> SetOpening(
        Guid id, OpeningRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var user = await db.Users.FirstOrDefaultAsync(u => u.Id == id, cancel);
        if (user is null) return TypedResults.NotFound();
        if (user.Version != request.Version) return ApiProblem.Conflict("changedMeanwhile");
        if (Reason(request.Reason, required: false, out var reason) is { } badReason) return badReason;
        if (request.Date is null && (request.Minutes != 0 || request.Days != 0)) return ApiProblem.Invalid("date", "required");
        if (Amounts(request.Minutes, request.Days, "") is { } badAmount) return badAmount;
        if (request.Date is { } date && user.EmployedTo is { } end && date > end) return ApiProblem.Invalid("date", "afterEmployment");

        var lines = await db.BalanceEntries.AsNoTracking().Where(e => e.UserId == id && e.Kind == BalanceKind.Opening).ToListAsync(cancel);
        var oldMinutes = (int)lines.Where(l => l.Account == BalanceAccount.Minutes).Sum(l => l.Amount);
        var oldDays = lines.Where(l => l.Account == BalanceAccount.Days).Sum(l => l.Amount);
        var before = new { Date = user.OpeningDate, Minutes = oldMinutes, Days = oldDays };

        if (request.Date != user.OpeningDate)
        {
            if (await SettlementBook.ClosedThroughAsync(db, id, cancel) is not null) return ApiProblem.Invalid("date", "monthClosed");
            var start = request.Date is { } day && day > user.EmployedFrom ? day : user.EmployedFrom;
            if (await db.Absences.AnyAsync(a => a.UserId == id && a.Kind == AbsenceKind.Vacation && a.FirstDay < start
                && (a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested), cancel))
                return ApiProblem.Invalid("date", "vacationBefore");
            if (user.OpeningDate is { } oldDay) db.BalanceEntries.AddRange(OpeningLines(id, oldDay, -oldMinutes, -oldDays, admin, now, reason));
            if (request.Date is { } newDay) db.BalanceEntries.AddRange(OpeningLines(id, newDay, request.Minutes, request.Days, admin, now, reason));
            user.OpeningDate = request.Date;
        }
        else if (request.Date is { } same)
        {
            db.BalanceEntries.AddRange(OpeningLines(id, same, request.Minutes - oldMinutes, request.Days - oldDays, admin, now, reason));
        }

        // Saved even when only amounts change, so the version moves on and a form opened before is refused.
        db.Entry(user).Property(u => u.OpeningDate).IsModified = true;
        db.Entry(user).Property(u => u.Version).OriginalValue = request.Version;
        await VacationBalance.AlignYearlyDaysAsync(db, user, admin, now, cancel);
        db.Record(clock, admin, "person", user.Id, "opening", before, new { request.Date, request.Minutes, request.Days }, user.Id, reason);

        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        return TypedResults.Ok(await ViewAsync(db, user, admin, now, cancel));
    }

    /// <summary>
    /// A correction on one account, such as hours paid out or days agreed separately. Dated after the last closed
    /// month, so closed months keep the balance they had, and not in the future.
    /// </summary>
    private static async Task<Results<Ok<PersonView>, NotFound, ValidationProblem>> Correct(
        Guid id, CorrectionRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, cancel);
        if (user is null) return TypedResults.NotFound();
        if (Reason(request.Reason, required: true, out var reason) is { } badReason) return badReason;
        if (request.Amount == 0) return ApiProblem.Invalid("amount", "required");
        var fits = request.Account == BalanceAccount.Minutes
            ? request.Amount % 1 == 0 && Math.Abs(request.Amount) <= MinutesMax
            : request.Amount * 2 % 1 == 0 && Math.Abs(request.Amount) <= DaysMax;
        if (!fits) return ApiProblem.Invalid("amount", "invalid");
        if (request.Date > WorkCalendar.DayOf(now)) return ApiProblem.Invalid("date", "future");
        if (request.Date < user.CountedFrom) return ApiProblem.Invalid("date", "beforeStart");
        if (await SettlementBook.ClosedThroughAsync(db, id, cancel) is { } closed && request.Date <= closed) return ApiProblem.Invalid("date", "inClosedMonth");

        var line = new BalanceEntry
        {
            UserId = id, Account = request.Account, Kind = BalanceKind.Correction, Date = request.Date, Amount = request.Amount,
            Note = reason, CreatedAt = now, CreatedBy = admin,
        };
        db.BalanceEntries.Add(line);
        db.Record(clock, admin, "person", user.Id, "correction", null, new { line.Account, line.Date, line.Amount }, user.Id, reason);
        await db.SaveChangesAsync(cancel);
        return TypedResults.Ok(await ViewAsync(db, user, admin, now, cancel));
    }

    /// <summary>
    /// The time and absences the person has must stay inside the employment, and months already closed must keep
    /// the days they were counted for.
    /// </summary>
    private static async Task<ValidationProblem?> EmploymentProblemAsync(
        AppDbContext db, User user, LocalDate from, LocalDate? to, Instant now, CancellationToken cancel)
    {
        var start = WorkCalendar.BoundsOf(from).Start;
        if (await db.TimeEntries.AnyAsync(e => e.UserId == user.Id && e.StartedAt < start, cancel)
            || await db.Absences.AnyAsync(a => a.UserId == user.Id && a.FirstDay < from
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested), cancel))
            return ApiProblem.Invalid("employedFrom", "hasTimeBefore");
        if (to is { } last)
        {
            var end = WorkCalendar.BoundsOf(last).End;
            var runsPast = now > end;
            if (await db.TimeEntries.AnyAsync(e => e.UserId == user.Id && (e.StartedAt >= end || e.EndedAt > end || (e.EndedAt == null && runsPast)), cancel)
                || await db.Absences.AnyAsync(a => a.UserId == user.Id && a.LastDay > last
                    && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested), cancel))
                return ApiProblem.Invalid("employedTo", "hasTimeAfter");
        }

        if (await SettlementBook.ClosedThroughAsync(db, user.Id, cancel) is { } closed)
        {
            var counted = user.OpeningDate is { } opening && opening > from ? opening : from;
            if (counted != user.CountedFrom) return ApiProblem.Invalid("employedFrom", "monthClosed");
            if (to < closed) return ApiProblem.Invalid("employedTo", "monthClosed");
        }
        return null;
    }

    private static ValidationProblem? Details(
        string? email, string? name, LocalDate from, LocalDate? to, decimal vacationDays, string? language,
        out string cleanEmail, out string cleanName)
    {
        cleanEmail = email?.Trim().ToLowerInvariant() ?? "";
        cleanName = name?.Trim() ?? "";
        if (cleanEmail.Length == 0) return ApiProblem.Invalid("email", "required");
        if (cleanEmail.Length > 254 || !EmailShape().IsMatch(cleanEmail)) return ApiProblem.Invalid("email", "invalid");
        if (cleanName.Length == 0) return ApiProblem.Invalid("name", "required");
        if (cleanName.Length > 120) return ApiProblem.Invalid("name", "tooLong");
        if (from.Year is < 1990 or > 2100) return ApiProblem.Invalid("employedFrom", "invalid");
        if (to < from) return ApiProblem.Invalid("employedTo", "beforeFirst");
        if (vacationDays is < 0 or > 60 || vacationDays * 2 % 1 != 0) return ApiProblem.Invalid("vacationDaysPerYear", "invalid");
        if (language is not null && !User.Languages.Contains(language)) return ApiProblem.Invalid("language", "invalid");
        return null;
    }

    private static ValidationProblem? Amounts(int minutes, decimal days, string prefix)
    {
        string Field(string name) => prefix.Length == 0 ? name : prefix + char.ToUpperInvariant(name[0]) + name[1..];
        if (Math.Abs(minutes) > MinutesMax) return ApiProblem.Invalid(Field("minutes"), "invalid");
        if (Math.Abs(days) > DaysMax || days * 2 % 1 != 0) return ApiProblem.Invalid(Field("days"), "invalid");
        return null;
    }

    private static ValidationProblem? Reason(string? typed, bool required, out string? reason)
    {
        reason = string.IsNullOrWhiteSpace(typed) ? null : typed.Trim();
        if (required && reason is null) return ApiProblem.Invalid("reason", "required");
        return reason?.Length > AuditEntry.ReasonMax ? ApiProblem.Invalid("reason", "tooLong") : null;
    }

    private static IEnumerable<BalanceEntry> OpeningLines(Guid person, LocalDate day, int minutes, decimal days, Guid admin, Instant now, string? note)
    {
        if (minutes != 0)
            yield return new BalanceEntry
            {
                UserId = person, Account = BalanceAccount.Minutes, Kind = BalanceKind.Opening, Date = day, Amount = minutes,
                Note = note, CreatedAt = now, CreatedBy = admin,
            };
        if (days != 0)
            yield return new BalanceEntry
            {
                UserId = person, Account = BalanceAccount.Days, Kind = BalanceKind.Opening, Date = day, Amount = days,
                Note = note, CreatedAt = now, CreatedBy = admin,
            };
    }

    private static object Snapshot(User u, int? openingMinutes = null, decimal? openingDays = null) => new
    {
        u.Email, Name = u.DisplayName, u.Role, u.IsActive, u.EmployedFrom, u.EmployedTo, u.VacationDaysPerYear, u.Language,
        u.OpeningDate, OpeningMinutes = openingMinutes, OpeningDays = openingDays,
    };

    private static async Task<PersonView> ViewAsync(AppDbContext db, User user, Guid me, Instant now, CancellationToken cancel)
    {
        var left = (await VacationBalance.LeftAsync(db, [user], WorkCalendar.DayOf(now).Year, now, cancel))[user.Id];
        var lines = await db.BalanceEntries.AsNoTracking().Where(e => e.UserId == user.Id)
            .OrderByDescending(e => e.Date).ThenByDescending(e => e.Id).ToListAsync(cancel);
        var creatorIds = lines.Select(l => l.CreatedBy).OfType<Guid>().Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => creatorIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
        return new PersonView(
            user.Id, user.DisplayName, user.Email, user.Role, user.IsActive, user.Language,
            user.EmployedFrom, user.EmployedTo, user.VacationDaysPerYear,
            user.OpeningDate,
            (int)lines.Where(l => l.Account == BalanceAccount.Minutes && l.Kind == BalanceKind.Opening).Sum(l => l.Amount),
            lines.Where(l => l.Account == BalanceAccount.Days && l.Kind == BalanceKind.Opening).Sum(l => l.Amount),
            user.CountedFrom,
            (int)lines.Where(l => l.Account == BalanceAccount.Minutes).Sum(l => l.Amount), left,
            await SettlementBook.ClosedThroughAsync(db, user.Id, cancel), user.EntraObjectId is not null, user.Id == me, user.Version,
            [.. lines.Select(l => new AccountLine(
                l.Id, l.Account, l.Kind, l.Date, l.Amount, l.Note, l.CreatedAt, l.CreatedBy is { } by ? names.GetValueOrDefault(by) : null))]);
    }

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    private static partial Regex EmailShape();
}
