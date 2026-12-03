using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Settlement;
using XarpTime.Core.Absences;
using XarpTime.Core.Time;

namespace XarpTime.Api.Features.Absences;

/// <summary>
/// An absence in the admin's list, with the person's vacation days left before it is decided. <paramref name="Locked"/>:
/// it lies (partly) in a month closed for the person, so it cannot change until the month is reopened.
/// </summary>
public record AdminAbsence(Guid PersonId, string PersonName, decimal DaysLeft, bool Locked, AbsenceView Absence);

/// <summary>An absence an admin enters for someone. It is approved at once.</summary>
public record AdminAbsenceRequest(Guid PersonId, AbsenceKind Kind, LocalDate FirstDay, LocalDate LastDay, bool HalfDay, string? Note);

/// <summary>What waits for a decision, oldest first, and what was decided lately, newest first.</summary>
public record AdminAbsences(List<AdminAbsence> Open, List<AdminAbsence> Decided);

/// <summary>Admins approve and refuse requests, and confirm or refuse cancellations. Every decision is in the history.</summary>
public static class AbsenceAdminEndpoints
{
    public const int DecidedMax = 200;

    public static void MapAbsenceAdmin(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin/absences").WithTags("Absences").RequireAuthorization(Policies.Admin);
        admin.MapGet("/", List);
        admin.MapPost("/", Enter);
        admin.MapPost("/{id:guid}/approve", ApproveRequest);
        admin.MapPost("/{id:guid}/reject", Reject);
        admin.MapPost("/{id:guid}/cancel", Cancel);
        admin.MapPost("/{id:guid}/keep", Keep);
    }

    private static async Task<Ok<AdminAbsences>> List(AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var open = await db.Absences.AsNoTracking()
            .Where(a => a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.CancelRequested)
            .OrderBy(a => a.RequestedAt).ToListAsync(cancel);
        var decided = await db.Absences.AsNoTracking()
            .Where(a => a.Status != AbsenceStatus.Pending && a.Status != AbsenceStatus.CancelRequested)
            .OrderByDescending(a => a.DecidedAt ?? a.RequestedAt).Take(DecidedMax).ToListAsync(cancel);

        var ids = open.Concat(decided).Select(a => a.UserId).Distinct().ToList();
        var people = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, cancel);
        var left = await VacationBalance.LeftAsync(db, people.Values, WorkCalendar.DayOf(now).Year, now, cancel);
        var closedThrough = await SettlementBook.ClosedThroughAsync(db, ids, cancel);

        async Task<List<AdminAbsence>> Rows(List<Absence> absences) =>
            (await AbsenceEndpoints.ToViewsAsync(db, absences, cancel))
            .Select(view => (view, user: people[absences.First(a => a.Id == view.Id).UserId]))
            .Select(row => new AdminAbsence(
                row.user.Id, row.user.DisplayName, left[row.user.Id],
                closedThrough.TryGetValue(row.user.Id, out var closed) && row.view.FirstDay <= closed, row.view)).ToList();
        return TypedResults.Ok(new AdminAbsences(await Rows(open), await Rows(decided)));
    }

    /// <summary>
    /// An absence the admin enters for someone, such as sick leave reported by phone. It needs no request and is
    /// approved at once; a vacation takes its days off the balance. The history shows who entered it.
    /// </summary>
    private static async Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> Enter(
        AdminAbsenceRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == request.PersonId, cancel);
        if (user is null) return TypedResults.NotFound();
        var asked = new AbsenceRequest(request.Kind, request.FirstDay, request.LastDay, request.HalfDay, request.Note);
        if (AbsenceEndpoints.Check(asked, user) is { } wrong) return wrong;
        if (AbsenceEndpoints.Clean(request.Note, out var note)) return ApiProblem.Invalid("note", "tooLong");

        var absence = new Absence
        {
            UserId = user.Id, Kind = request.Kind, FirstDay = request.FirstDay, LastDay = request.LastDay, HalfDay = request.HalfDay,
            Note = note, Status = AbsenceStatus.Pending, RequestedAt = now,
        };
        db.Absences.Add(absence);
        AbsenceEndpoints.Approve(db, absence, admin, now);
        db.Record(clock, admin, "absence", absence.Id, "entered", null, AbsenceEndpoints.Snapshot(absence), user.Id);

        if (await AbsenceEndpoints.SaveAsync(db, cancel) is { } problem) return problem;
        return TypedResults.Ok((await AbsenceEndpoints.ToViewsAsync(db, [absence], cancel))[0]);
    }

    private static Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> ApproveRequest(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        DecideAsync(id, request, principal, db, clock, cancel, (absence, admin, now, _) =>
        {
            if (absence.Status != AbsenceStatus.Pending) return null;
            AbsenceEndpoints.Approve(db, absence, admin, now);
            return "approved";
        });

    private static Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> Reject(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        DecideAsync(id, request, principal, db, clock, cancel, (absence, admin, now, reason) =>
        {
            if (absence.Status != AbsenceStatus.Pending) return null;
            absence.Status = AbsenceStatus.Rejected;
            absence.DecidedBy = admin;
            absence.DecidedAt = now;
            absence.DecisionNote = reason;
            return "rejected";
        });

    /// <summary>Confirms a cancellation the person asked for, or cancels an approved absence directly.</summary>
    private static Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> Cancel(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        DecideAsync(id, request, principal, db, clock, cancel, (absence, admin, now, reason) =>
        {
            if (!absence.IsApproved) return null;
            AbsenceEndpoints.CancelApproved(db, absence, admin, now, reason);
            return "cancelled";
        });

    /// <summary>Refuses a cancellation: the absence stays approved.</summary>
    private static Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> Keep(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        DecideAsync(id, request, principal, db, clock, cancel, (absence, admin, now, reason) =>
        {
            if (absence.Status != AbsenceStatus.CancelRequested) return null;
            absence.Status = AbsenceStatus.Approved;
            absence.DecidedBy = admin;
            absence.DecidedAt = now;
            absence.DecisionNote = reason;
            return "kept";
        });

    /// <summary>
    /// Loads the absence, checks it is still the version the admin saw, applies the decision and records it.
    /// The decision returns its name for the history, or null when the absence is not in a state it applies to.
    /// </summary>
    private static async Task<Results<Ok<AbsenceView>, NotFound, ValidationProblem, ProblemHttpResult>> DecideAsync(
        Guid id, AbsenceDecision request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel,
        Func<Absence, Guid, Instant, string?, string?> decide)
    {
        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var absence = await db.Absences.FirstOrDefaultAsync(a => a.Id == id, cancel);
        if (absence is null) return TypedResults.NotFound();
        if (absence.Version != request.Version) return ApiProblem.Conflict("changedMeanwhile");
        if (AbsenceEndpoints.Clean(request.Reason, out var reason)) return ApiProblem.Invalid("reason", "tooLong");

        var before = AbsenceEndpoints.Snapshot(absence);
        if (decide(absence, admin, now, reason) is not { } action) return ApiProblem.Conflict("alreadyDecided");
        db.Entry(absence).Property(a => a.Version).OriginalValue = request.Version;
        db.Record(clock, admin, "absence", absence.Id, action, before, AbsenceEndpoints.Snapshot(absence), absence.UserId, reason);

        if (await AbsenceEndpoints.SaveAsync(db, cancel) is { } problem) return problem;
        return TypedResults.Ok((await AbsenceEndpoints.ToViewsAsync(db, [absence], cancel))[0]);
    }
}
