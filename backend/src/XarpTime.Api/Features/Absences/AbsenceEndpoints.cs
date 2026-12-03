using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using Npgsql;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Settlement;
using XarpTime.Core.Absences;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Absences;

/// <summary>One absence. <paramref name="DecidedBy"/> is the name of the admin who decided last.</summary>
public record AbsenceView(
    Guid Id, AbsenceKind Kind, LocalDate FirstDay, LocalDate LastDay, bool HalfDay, decimal Days, string? Note,
    AbsenceStatus Status, Instant RequestedAt, string? DecidedBy, Instant? DecidedAt, string? DecisionNote, uint Version);

/// <summary>Every day up to <paramref name="ClosedThrough"/> is in a closed month: absences there cannot change.</summary>
public record MyAbsences(DaysBalance Balance, List<AbsenceView> Absences, LocalDate? ClosedThrough);

/// <summary>A new absence. An admin's own absence is approved at once.</summary>
public record AbsenceRequest(AbsenceKind Kind, LocalDate FirstDay, LocalDate LastDay, bool HalfDay, string? Note);

/// <summary>A change of status. <paramref name="Version"/> is the one the person saw; <paramref name="Reason"/> is optional.</summary>
public record AbsenceDecision(uint Version, string? Reason);

/// <summary>An absence in the team calendar. The kind is only shown to admins and to the person themselves.</summary>
public record TeamAbsence(LocalDate FirstDay, LocalDate LastDay, bool HalfDay, AbsenceStatus Status, AbsenceKind? Kind);

public record TeamPerson(Guid Id, string Name, bool IsMe, List<TeamAbsence> Absences);

public record TeamCalendar(LocalDate From, LocalDate To, List<TeamPerson> People);

/// <summary>A person's own absences, and the team calendar. The person always comes from the sign-in.</summary>
public static class AbsenceEndpoints
{
    public const int TeamRangeMaxDays = 62;

    public static void MapAbsences(this IEndpointRouteBuilder app)
    {
        var absences = app.MapGroup("/api/absences").WithTags("Absences").RequireAuthorization(Policies.Employee);
        absences.MapGet("/mine", Mine);
        absences.MapGet("/team", Team);
        absences.MapPost("/", Request);
        absences.MapPost("/{id:guid}/cancel", Cancel);
    }

    private static async Task<Ok<MyAbsences>> Mine(ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == principal.UserId(), cancel);
        var balance = await VacationBalance.OfAsync(db, user, WorkCalendar.DayOf(now), now, cancel);
        var absences = await db.Absences.AsNoTracking().Where(a => a.UserId == user.Id)
            .OrderByDescending(a => a.FirstDay).ThenByDescending(a => a.RequestedAt).ToListAsync(cancel);
        return TypedResults.Ok(new MyAbsences(balance, await ToViewsAsync(db, absences, cancel), await SettlementBook.ClosedThroughAsync(db, user.Id, cancel)));
    }

    /// <summary>Who is away from one date to another: everyone employed then, the signed-in person first.</summary>
    private static async Task<Results<Ok<TeamCalendar>, ValidationProblem>> Team(
        string from, string to, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancel)
    {
        var first = LocalDatePattern.Iso.Parse(from);
        var last = LocalDatePattern.Iso.Parse(to);
        if (!first.Success) return ApiProblem.Invalid("from", "invalid");
        if (!last.Success || last.Value < first.Value) return ApiProblem.Invalid("to", "invalid");
        if (Period.Between(first.Value, last.Value, PeriodUnits.Days).Days >= TeamRangeMaxDays) return ApiProblem.Invalid("to", "rangeTooLong");
        var (start, end) = (first.Value, last.Value);

        var me = principal.UserId();
        var admin = principal.IsInRole(nameof(UserRole.Admin));
        var people = await db.Users.AsNoTracking()
            .Where(u => (u.IsActive || u.Id == me) && u.EmployedFrom <= end && (u.EmployedTo == null || u.EmployedTo >= start))
            .Select(u => new { u.Id, u.DisplayName }).ToListAsync(cancel);
        var absences = await db.Absences.AsNoTracking()
            .Where(a => a.FirstDay <= end && a.LastDay >= start
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .OrderBy(a => a.FirstDay).ToListAsync(cancel);

        var rows = people
            .OrderByDescending(p => p.Id == me).ThenBy(p => p.DisplayName)
            .Select(p => new TeamPerson(p.Id, p.DisplayName, p.Id == me, absences.Where(a => a.UserId == p.Id)
                .Select(a => new TeamAbsence(a.FirstDay, a.LastDay, a.HalfDay, a.Status, admin || p.Id == me ? a.Kind : null)).ToList()))
            .ToList();
        return TypedResults.Ok(new TeamCalendar(start, end, rows));
    }

    private static async Task<Results<Ok<AbsenceView>, ValidationProblem, ProblemHttpResult>> Request(
        AbsenceRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == principal.UserId(), cancel);
        if (Check(request, user) is { } wrong) return wrong;
        if (Clean(request.Note, out var note)) return ApiProblem.Invalid("note", "tooLong");

        var absence = new Absence
        {
            UserId = user.Id,
            Kind = request.Kind,
            FirstDay = request.FirstDay,
            LastDay = request.LastDay,
            HalfDay = request.HalfDay,
            Note = note,
            Status = AbsenceStatus.Pending,
            RequestedAt = now,
        };
        db.Absences.Add(absence);
        if (user.Role == UserRole.Admin)
        {
            // An admin's own absence needs nobody's approval. The history shows it was approved this way.
            Approve(db, absence, user.Id, now);
            db.Record(clock, user.Id, "absence", absence.Id, "approvedOwn", null, Snapshot(absence), user.Id);
        }
        else
        {
            db.Record(clock, user.Id, "absence", absence.Id, "requested", null, Snapshot(absence), user.Id);
        }

        if (await SaveAsync(db, cancel) is { } problem) return problem;
        return TypedResults.Ok((await ToViewsAsync(db, [absence], cancel))[0]);
    }

    /// <summary>
    /// A waiting request is withdrawn at once. Cancelling an approved absence goes to an admin for confirmation;
    /// an admin's own is cancelled at once.
    /// </summary>
    private static async Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> Cancel(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (me, now) = (principal.UserId(), clock.GetCurrentInstant());
        var absence = await db.Absences.FirstOrDefaultAsync(a => a.Id == id && a.UserId == me, cancel);
        if (absence is null) return TypedResults.NotFound();
        if (absence.Version != request.Version) return ApiProblem.Conflict("changedMeanwhile");
        if (Clean(request.Reason, out var reason)) return ApiProblem.Invalid("reason", "tooLong");

        var before = Snapshot(absence);
        string action;
        switch (absence.Status)
        {
            case AbsenceStatus.Pending:
                absence.Status = AbsenceStatus.Withdrawn;
                action = "withdrawn";
                break;
            case AbsenceStatus.Approved when principal.IsInRole(nameof(UserRole.Admin)):
                CancelApproved(db, absence, me, now, reason);
                action = "cancelledOwn";
                break;
            case AbsenceStatus.Approved:
                absence.Status = AbsenceStatus.CancelRequested;
                action = "cancelRequested";
                break;
            default:
                return ApiProblem.Conflict("alreadyDecided");
        }
        db.Entry(absence).Property(a => a.Version).OriginalValue = request.Version;
        db.Record(clock, me, "absence", absence.Id, action, before, Snapshot(absence), me, reason);

        if (await SaveAsync(db, cancel) is { } problem) return problem;
        return TypedResults.Ok((await ToViewsAsync(db, [absence], cancel))[0]);
    }

    /// <summary>The rules for a new absence. The database checks the same and refuses overlaps.</summary>
    internal static ValidationProblem? Check(AbsenceRequest request, User user)
    {
        if (request.LastDay < request.FirstDay) return ApiProblem.Invalid("lastDay", "beforeFirst");
        if (Period.Between(request.FirstDay, request.LastDay, PeriodUnits.Days).Days >= Absence.SpanMax) return ApiProblem.Invalid("lastDay", "tooLong");
        if (request.HalfDay && (request.Kind != AbsenceKind.Vacation || request.FirstDay != request.LastDay)) return ApiProblem.Invalid("halfDay", "oneVacationDay");
        if (WorkCalendar.CountWorkdays(request.FirstDay, request.LastDay) == 0) return ApiProblem.Invalid("lastDay", "noWorkdays");
        if (request.FirstDay < user.EmployedFrom || (user.EmployedTo is { } end && request.LastDay > end)) return ApiProblem.Invalid("firstDay", "notEmployed");
        return null;
    }

    /// <summary>Trims a note; empty becomes nothing. True when it is too long.</summary>
    internal static bool Clean(string? text, out string? clean)
    {
        clean = string.IsNullOrWhiteSpace(text) ? null : text.Trim();
        return clean?.Length > Absence.NoteMax;
    }

    /// <summary>Approves an absence. A vacation takes its days off the balance.</summary>
    internal static void Approve(AppDbContext db, Absence absence, Guid admin, Instant now)
    {
        absence.Status = AbsenceStatus.Approved;
        absence.DecidedBy = admin;
        absence.DecidedAt = now;
        if (absence.Kind == AbsenceKind.Vacation) db.BalanceEntries.AddRange(VacationBalance.VacationLines(absence, -1, admin, now));
    }

    /// <summary>Cancels an approved absence. A vacation gives its days back.</summary>
    internal static void CancelApproved(AppDbContext db, Absence absence, Guid admin, Instant now, string? reason)
    {
        absence.Status = AbsenceStatus.Cancelled;
        absence.DecidedBy = admin;
        absence.DecidedAt = now;
        absence.DecisionNote = reason;
        if (absence.Kind == AbsenceKind.Vacation) db.BalanceEntries.AddRange(VacationBalance.VacationLines(absence, +1, admin, now, "cancelled"));
    }

    internal static object Snapshot(Absence a) =>
        new { a.Kind, a.FirstDay, a.LastDay, a.HalfDay, a.Days, a.Note, a.Status, a.DecisionNote };

    /// <summary>Saves the change, its balance lines and its history together.</summary>
    internal static async Task<ProblemHttpResult?> SaveAsync(AppDbContext db, CancellationToken cancel)
    {
        try
        {
            await db.SaveChangesAsync(cancel);
            return null;
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        catch (DbUpdateException error) when (error.IsMonthClosed())
        {
            return ApiProblem.Conflict("monthClosed");
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.ExclusionViolation })
        {
            return ApiProblem.Conflict("overlaps");
        }
    }

    internal static async Task<List<AbsenceView>> ToViewsAsync(AppDbContext db, IReadOnlyCollection<Absence> absences, CancellationToken cancel)
    {
        var deciders = absences.Where(a => a.DecidedBy != null).Select(a => a.DecidedBy!.Value).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => deciders.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
        return absences.Select(a => new AbsenceView(
            a.Id, a.Kind, a.FirstDay, a.LastDay, a.HalfDay, a.Days, a.Note, a.Status, a.RequestedAt,
            a.DecidedBy is { } by ? names.GetValueOrDefault(by) : null, a.DecidedAt, a.DecisionNote, a.Version)).ToList();
    }
}
