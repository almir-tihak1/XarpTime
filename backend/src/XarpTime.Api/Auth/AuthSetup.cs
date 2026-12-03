using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Auth;

public static class Policies
{
    public const string Employee = "employee";
    public const string Admin = "admin";
}

public static class AuthSetup
{
    /// <summary>
    /// Our own session cookie, and Microsoft sign-in when the app is registered in Entra ID. Outside development the
    /// app does not start without it, because there is no other way in.
    /// </summary>
    public static void AddSessionAuth(this IServiceCollection services, IConfiguration configuration, IHostEnvironment environment)
    {
        var entra = configuration.GetSection(EntraSettings.Section).Get<EntraSettings>() ?? new EntraSettings();
        if (!environment.IsDevelopment() && !entra.IsConfigured)
        {
            throw new InvalidOperationException(
                "Microsoft sign-in is not configured. Set Entra:TenantId, Entra:ClientId and Entra:ClientSecret (see docs/azure.md).");
        }
        services.AddSingleton(entra);

        var authentication = services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(options =>
            {
                // __Host-: the browser keeps it only for this exact site, over HTTPS, for every path.
                options.Cookie.Name = environment.IsDevelopment() ? "xarp.session" : "__Host-xarp.session";
                options.Cookie.Path = "/";
                options.Cookie.HttpOnly = true;
                options.Cookie.SameSite = SameSiteMode.Lax;
                options.Cookie.SecurePolicy = environment.IsDevelopment()
                    ? CookieSecurePolicy.SameAsRequest
                    : CookieSecurePolicy.Always;
                options.ExpireTimeSpan = TimeSpan.FromHours(12);
                options.SlidingExpiration = true;

                // This is an API: answer with a status code instead of redirecting to a login page.
                options.Events.OnRedirectToLogin = context => Status(context, StatusCodes.Status401Unauthorized);
                options.Events.OnRedirectToAccessDenied = context => Status(context, StatusCodes.Status403Forbidden);
                options.Events.OnValidatePrincipal = RefreshFromDatabase;
            });
        if (entra.IsConfigured) authentication.AddMicrosoftSignIn(entra);

        services.AddAuthorizationBuilder()
            .AddPolicy(Policies.Employee, policy => policy.RequireAuthenticatedUser())
            .AddPolicy(Policies.Admin, policy => policy.RequireRole(nameof(UserRole.Admin)))
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
    }

    /// <summary>
    /// The role and the active flag come from the database on every request, so a changed role or a
    /// deactivated person takes effect at once and not only when the session ends.
    /// </summary>
    private static async Task RefreshFromDatabase(CookieValidatePrincipalContext context)
    {
        var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
        User? user = null;
        if (Guid.TryParse(context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id))
        {
            user = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Id == id, context.HttpContext.RequestAborted);
        }

        if (user is not { IsActive: true })
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return;
        }

        context.ReplacePrincipal(SessionPrincipal.For(user));
    }

    private static Task Status(RedirectContext<CookieAuthenticationOptions> context, int status)
    {
        context.Response.StatusCode = status;
        return Task.CompletedTask;
    }
}
