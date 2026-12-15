using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;

namespace XarpTime.Api.Features.Time;

/// <summary>Ends a timer or break someone forgot; without a time, now.</summary>
public record AdminStop(LocalDateTime? At);

/// <summary>
/// Admins fix someone else's time with the same rules as for one's own. An admin can also end a break someone forgot.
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
        Guid person, NewEntryRequest request, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (!await ExistsAsync(db, person, cancel)) return TypedResults.NotFound();
        return await TimeEndpoints.AddAsync(db, clock, person, request, cancel) switch
        {
            { Result: Ok<EntryView> ok } => ok,
            { Result: ValidationProblem invalid } => invalid,
            { Result: ProblemHttpResult problem } => problem,
            _ => throw new InvalidOperationException(),
        };
    }

    private static Task<Results<Ok<EntryView>, NotFound, ValidationProblem, ProblemHttpResult>> Change(
        Guid person, Guid id, EntryChange request, AppDbContext db, IClock clock, CancellationToken cancel) =>
        TimeEndpoints.ChangeAsync(db, clock, person, id, request, cancel);

    private static Task<Results<NoContent, NotFound, ProblemHttpResult>> Delete(
        Guid person, Guid id, AppDbContext db, IClock clock, CancellationToken cancel) =>
        TimeEndpoints.DeleteAsync(db, clock, person, id, cancel);

    private static async Task<Results<Ok<TimerState>, NotFound, ProblemHttpResult>> Stop(
        Guid person, AdminStop request, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (!await ExistsAsync(db, person, cancel)) return TypedResults.NotFound();
        return await TimeEndpoints.StopAsync(db, clock, person, request.At, true, cancel) switch
        {
            { Result: Ok<TimerState> ok } => ok,
            { Result: ProblemHttpResult problem } => problem,
            _ => throw new InvalidOperationException(),
        };
    }

    private static Task<bool> ExistsAsync(AppDbContext db, Guid person, CancellationToken cancel) =>
        db.Users.AnyAsync(u => u.Id == person, cancel);
}
