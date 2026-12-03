using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Account;

public record MeResponse(Guid Id, string Name, string Email, UserRole Role, string Language);

public record ChangeLanguageRequest(string Language);

public record DevUserResponse(string Email, string Name, UserRole Role);

public record DevLoginRequest(string Email);

/// <summary>How people can sign in here: with Microsoft, and on a developer's computer without a password.</summary>
public record SignInMethods(bool Microsoft, bool Dev);

public static class AccountEndpoints
{
    public static void MapAccount(this IEndpointRouteBuilder app, IHostEnvironment environment, EntraSettings entra)
    {
        var auth = app.MapGroup("/api/auth").WithTags("Account");

        auth.MapGet("/methods", () => TypedResults.Ok(new SignInMethods(entra.IsConfigured, environment.IsDevelopment()))).AllowAnonymous();
        if (entra.IsConfigured) auth.MapGet("/microsoft", Microsoft).AllowAnonymous().ExcludeFromDescription();

        auth.MapGet("/me", Me).RequireAuthorization(Policies.Employee);
        auth.MapPut("/me/language", ChangeLanguage).RequireAuthorization(Policies.Employee);
        auth.MapPost("/logout", (Delegate)Logout).RequireAuthorization(Policies.Employee);

        // Sign-in without a password exists only on a developer's computer.
        if (environment.IsDevelopment())
        {
            auth.MapGet("/dev-users", DevUsers).AllowAnonymous();
            auth.MapPost("/dev-login", DevLogin).AllowAnonymous();
        }
    }

    /// <summary>
    /// Sends the browser to Microsoft; it comes back signed in, or to the sign-in page with the reason. When
    /// Microsoft cannot be reached, the person lands on the sign-in page with a message instead of an error page.
    /// </summary>
    private static async Task<Results<EmptyHttpResult, RedirectHttpResult>> Microsoft(
        string? returnUrl, HttpContext context, ILoggerFactory loggers)
    {
        try
        {
            await context.ChallengeAsync(MicrosoftSignIn.Scheme,
                new AuthenticationProperties { RedirectUri = MicrosoftSignIn.SafeReturnAddress(returnUrl) });
            return TypedResults.Empty;
        }
        catch (Exception problem) when (!context.Response.HasStarted)
        {
            loggers.CreateLogger(nameof(MicrosoftSignIn)).LogError(problem, "Microsoft sign-in could not start.");
            return TypedResults.Redirect(MicrosoftSignIn.ProblemAddress(SignInProblem.Failed));
        }
    }

    private static async Task<Ok<MeResponse>> Me(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancel)
    {
        var id = principal.UserId();
        var user = await db.Users.AsNoTracking().SingleAsync(u => u.Id == id, cancel);
        return TypedResults.Ok(ToResponse(user));
    }

    private static async Task<Results<Ok<MeResponse>, ValidationProblem>> ChangeLanguage(
        ChangeLanguageRequest request, ClaimsPrincipal principal, AppDbContext db, CancellationToken cancel)
    {
        if (!User.Languages.Contains(request.Language))
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["language"] = ["unsupported"] });
        }

        var id = principal.UserId();
        var user = await db.Users.SingleAsync(u => u.Id == id, cancel);
        user.Language = request.Language;
        await db.SaveChangesAsync(cancel);
        return TypedResults.Ok(ToResponse(user));
    }

    private static async Task<NoContent> Logout(HttpContext context)
    {
        await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<List<DevUserResponse>>> DevUsers(AppDbContext db, CancellationToken cancel) =>
        TypedResults.Ok(await db.Users.AsNoTracking().Where(u => u.IsActive).OrderBy(u => u.DisplayName)
            .Select(u => new DevUserResponse(u.Email, u.DisplayName, u.Role)).ToListAsync(cancel));

    private static async Task<Results<Ok<MeResponse>, NotFound>> DevLogin(
        DevLoginRequest request, HttpContext context, AppDbContext db, CancellationToken cancel)
    {
        var email = request.Email.Trim().ToLowerInvariant();
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Email == email && u.IsActive, cancel);
        if (user is null) return TypedResults.NotFound();

        await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, SessionPrincipal.For(user));
        return TypedResults.Ok(ToResponse(user));
    }

    private static MeResponse ToResponse(User user) =>
        new(user.Id, user.DisplayName, user.Email, user.Role, user.Language);
}
