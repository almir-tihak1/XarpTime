using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Audit;

namespace XarpTime.Api.Features.Time;

public record AdminNewEntry(long TaskId, string? Note, LocalDateTime Start, LocalDateTime End, string? Reason);

public record AdminEntryChange(long? TaskId, string? Note, LocalDateTime Start, LocalDateTime? End, uint Version, string? Reason);

/// <summary>Ends a timer or break someone forgot; without a time, now.</summary>
public record AdminStop(LocalDateTime? At, string? Reason);

public record ReasonRequest(string? Reason);

/// <summary>
/// Admins fix someone else's time: the same rules as for one's own, but every change needs a reason and goes into
/// the history with the entry before and after. Closed months refuse changes here too.
/// </summary>
public static class TimeAdminEndpoints
{
    public static void MapTimeAdmin(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin/time/{person:guid}").WithTags("Time").RequireAuthorization(Policies.Admin);
        admin.MapGet("/state", State);
        admin.MapGet("/entries", Entries);
        admin.MapPost("/entries", Add);
        admin.MapPut("/entries/{id:guid}", Change);
        admin.MapDelete("/entries/{id:guid}", Delete);
        admin.MapPost("/stop", Stop);
    }

    private static async Task<Results<Ok<TimerState>, NotFound>> State(Guid person, AppDbContext db, IClock clock, CancellationToken cancel) =>
        await ExistsAsync(db, person, cancel)
            ? TypedResults.Ok(await TimeEndpoints.StateAsync(db, person, clock.GetCurrentInstant(), cancel))
            : TypedResults.NotFound();

    private static async Task<Results<Ok<EntriesView>, NotFound, ValidationProblem>> Entries(
        Guid person, string from, string to, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (!await ExistsAsync(db, person, cancel)) return TypedResults.NotFound();
        return await TimeEndpoints.EntriesOfAsync(db, person, from, to, clock.GetCurrentInstant(), cancel) switch
        {
            { Result: Ok<EntriesView> ok } => ok,
            { Result: ValidationProblem wrong } => wrong,
            _ => throw new InvalidOperationException(),
        };
    }

    private static async Task<Results<Ok<EntryView>, NotFound, ValidationProblem, ProblemHttpResult>> Add(
        Guid person, AdminNewEntry request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (!await ExistsAsync(db, person, cancel)) return TypedResults.NotFound();
        if (EditOf(principal, request.Reason, out var edit) is { } wrong) return wrong;
        var entry = new NewEntryRequest(request.TaskId, request.Note, request.Start, request.End);
        return await TimeEndpoints.AddAsync(db, clock, person, entry, edit, cancel) switch
        {
            { Result: Ok<EntryView> ok } => ok,
            { Result: ValidationProblem invalid } => invalid,
            { Result: ProblemHttpResult problem } => problem,
            _ => throw new InvalidOperationException(),
        };
    }

    private static async Task<Results<Ok<EntryView>, NotFound, ValidationProblem, ProblemHttpResult>> Change(
        Guid person, Guid id, AdminEntryChange request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (EditOf(principal, request.Reason, out var edit) is { } wrong) return wrong;
        var change = new EntryChange(request.TaskId, request.Note, request.Start, request.End, request.Version);
        return await TimeEndpoints.ChangeAsync(db, clock, person, id, change, edit, cancel);
    }

    private static async Task<Results<NoContent, NotFound, ValidationProblem, ProblemHttpResult>> Delete(
        Guid person, Guid id, [FromBody] ReasonRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (EditOf(principal, request.Reason, out var edit) is { } wrong) return wrong;
        return await TimeEndpoints.DeleteAsync(db, clock, person, id, edit, cancel) switch
        {
            { Result: NoContent done } => done,
            { Result: NotFound missing } => missing,
            { Result: ProblemHttpResult problem } => problem,
            _ => throw new InvalidOperationException(),
        };
    }

    private static async Task<Results<Ok<TimerState>, NotFound, ValidationProblem, ProblemHttpResult>> Stop(
        Guid person, AdminStop request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (!await ExistsAsync(db, person, cancel)) return TypedResults.NotFound();
        if (EditOf(principal, request.Reason, out var edit) is { } wrong) return wrong;
        return await TimeEndpoints.StopAsync(db, clock, person, request.At, edit, cancel) switch
        {
            { Result: Ok<TimerState> ok } => ok,
            { Result: ProblemHttpResult problem } => problem,
            _ => throw new InvalidOperationException(),
        };
    }

    /// <summary>The reason is required for every change to someone else's time.</summary>
    private static ValidationProblem? EditOf(ClaimsPrincipal principal, string? reason, out AdminEdit edit)
    {
        var clean = reason?.Trim() ?? "";
        edit = new AdminEdit(principal.UserId(), clean);
        if (clean.Length == 0) return ApiProblem.Invalid("reason", "required");
        return clean.Length > AuditEntry.ReasonMax ? ApiProblem.Invalid("reason", "tooLong") : null;
    }

    private static Task<bool> ExistsAsync(AppDbContext db, Guid person, CancellationToken cancel) =>
        db.Users.AnyAsync(u => u.Id == person, cancel);
}
