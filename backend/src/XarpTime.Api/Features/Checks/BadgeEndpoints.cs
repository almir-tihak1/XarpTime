using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Absences;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Checks;

/// <summary>
/// Counts for the menu. <paramref name="Requests"/>: requests and cancellations waiting for an admin (always 0 for
/// others). <paramref name="Checks"/>: problems not ignored, the person's own, or for admins everyone's.
/// </summary>
public record Badges(int Requests, int Checks);

public static class BadgeEndpoints
{
    public static void MapBadges(this IEndpointRouteBuilder app) =>
        app.MapGroup("/api/badges").WithTags("Checks").RequireAuthorization(Policies.Employee).MapGet("/", Get);

    private static async Task<Ok<Badges>> Get(ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var me = principal.UserId();
        var admin = principal.IsInRole(nameof(UserRole.Admin));
        var requests = admin
            ? await db.Absences.CountAsync(a => a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.CancelRequested, cancel)
            : 0;
        var users = await db.Users.AsNoTracking().Where(u => admin ? u.IsActive : u.Id == me).ToListAsync(cancel);
        return TypedResults.Ok(new Badges(requests, await CheckEndpoints.OpenCountAsync(db, users, clock.GetCurrentInstant(), cancel)));
    }
}
