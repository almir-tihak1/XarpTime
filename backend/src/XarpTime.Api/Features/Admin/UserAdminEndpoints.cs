using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Admin;

public record UserListItem(
    Guid Id, string Name, string Email, UserRole Role, bool IsActive, LocalDate EmployedFrom, LocalDate? EmployedTo);

public static class UserAdminEndpoints
{
    public static void MapUserAdmin(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin").WithTags("Admin").RequireAuthorization(Policies.Admin);
        admin.MapGet("/users", ListUsers);
    }

    private static async Task<Ok<List<UserListItem>>> ListUsers(AppDbContext db, CancellationToken cancel) =>
        TypedResults.Ok(await db.Users.AsNoTracking().OrderBy(u => u.DisplayName)
            .Select(u => new UserListItem(u.Id, u.DisplayName, u.Email, u.Role, u.IsActive, u.EmployedFrom, u.EmployedTo))
            .ToListAsync(cancel));
}
