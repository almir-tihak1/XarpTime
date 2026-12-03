using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using NodaTime;
using XarpTime.Api.Audit;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Auth;

/// <summary>
/// The company's Microsoft Entra ID tenant and this app's registration in it. The secret comes from Key Vault in
/// Azure and from user secrets on a developer's computer; it is never in a file in git.
/// </summary>
public sealed class EntraSettings
{
    public const string Section = "Entra";

    public string? TenantId { get; init; }

    public string? ClientId { get; init; }

    public string? ClientSecret { get; init; }

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(TenantId) && !string.IsNullOrWhiteSpace(ClientId) && !string.IsNullOrWhiteSpace(ClientSecret);
}

/// <summary>Why a Microsoft account could not sign in. The sign-in page explains each one.</summary>
public enum SignInProblem
{
    /// <summary>Nobody with this account or e-mail has been added to the app.</summary>
    Unknown,

    /// <summary>The person has been switched off.</summary>
    Inactive,

    /// <summary>The e-mail belongs to a person already linked to another Microsoft account.</summary>
    Taken,

    /// <summary>Microsoft did not finish the sign-in (cancelled, or an error there).</summary>
    Failed,
}

public sealed record SignInMatch(User? User, SignInProblem? Problem);

/// <summary>
/// Sign-in with a Microsoft account of the company. Microsoft only says who the person is; whether they may enter,
/// and with which role, is decided here from our own list of people. Tokens never leave the server: after the
/// sign-in only our own HttpOnly session cookie remains.
/// </summary>
public static class MicrosoftSignIn
{
    public const string Scheme = OpenIdConnectDefaults.AuthenticationScheme;

    public const string CallbackPath = "/signin-oidc";

    public static AuthenticationBuilder AddMicrosoftSignIn(this AuthenticationBuilder builder, EntraSettings entra) =>
        builder.AddOpenIdConnect(Scheme, options =>
        {
            options.Authority = $"https://login.microsoftonline.com/{entra.TenantId}/v2.0";
            options.ClientId = entra.ClientId;
            options.ClientSecret = entra.ClientSecret;
            options.SignInScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            options.CallbackPath = CallbackPath;

            // Authorization code with PKCE, answered with a plain redirect: the callback is an ordinary GET, so the
            // Lax session cookie and the request header guard work for it like for every other page.
            options.ResponseType = OpenIdConnectResponseType.Code;
            options.ResponseMode = OpenIdConnectResponseMode.Query;
            options.UsePkce = true;
            options.Scope.Clear();
            options.Scope.Add("openid");
            options.Scope.Add("profile");
            options.Scope.Add("email");
            options.SaveTokens = false;
            options.GetClaimsFromUserInfoEndpoint = false;
            options.MapInboundClaims = false;

            // Only accounts of the company's own tenant: the issuer must be that tenant's.
            options.TokenValidationParameters.ValidateIssuer = true;
            options.TokenValidationParameters.NameClaimType = "name";

            options.Events.OnRedirectToIdentityProvider = context =>
            {
                // On a shared computer the person picks their own account instead of using whoever is signed in.
                context.ProtocolMessage.Prompt = "select_account";
                return Task.CompletedTask;
            };
            options.Events.OnTokenValidated = SignInAsync;
            options.Events.OnRemoteFailure = context =>
            {
                context.HandleResponse();
                context.Response.Redirect(ProblemAddress(SignInProblem.Failed));
                return Task.CompletedTask;
            };
        });

    /// <summary>The sign-in page with the reason a sign-in did not work.</summary>
    public static string ProblemAddress(SignInProblem problem) => $"/?signin={problem.ToString().ToLowerInvariant()}";

    /// <summary>
    /// Finds the person for a Microsoft account: by the account's permanent id, or at the first sign-in by the
    /// company e-mail an admin entered. The first sign-in links the account, so a later e-mail change does not
    /// lock the person out, and another account with the same e-mail cannot take their place.
    /// </summary>
    public static async Task<SignInMatch> MatchAsync(AppDbContext db, IClock clock, Guid objectId, string? email, CancellationToken cancel)
    {
        var user = await db.Users.SingleOrDefaultAsync(u => u.EntraObjectId == objectId, cancel);
        if (user is null && !string.IsNullOrWhiteSpace(email))
        {
            var address = email.Trim().ToLowerInvariant();
            user = await db.Users.SingleOrDefaultAsync(u => u.Email == address, cancel);
            if (user is null) return new SignInMatch(null, SignInProblem.Unknown);
            if (user.EntraObjectId is not null) return new SignInMatch(null, SignInProblem.Taken);
            if (!user.IsActive) return new SignInMatch(null, SignInProblem.Inactive);

            user.EntraObjectId = objectId;
            db.Record(clock, user.Id, "person", user.Id, "linked", null, new { user.Email }, user.Id);
            await db.SaveChangesAsync(cancel);
        }

        if (user is null) return new SignInMatch(null, SignInProblem.Unknown);
        return user.IsActive ? new SignInMatch(user, null) : new SignInMatch(null, SignInProblem.Inactive);
    }

    /// <summary>Replaces Microsoft's identity with our own session, or sends the person back with the reason.</summary>
    private static async Task SignInAsync(TokenValidatedContext context)
    {
        var services = context.HttpContext.RequestServices;
        var claims = context.Principal!;
        var match = Guid.TryParse(claims.FindFirstValue("oid"), out var objectId)
            ? await MatchAsync(services.GetRequiredService<AppDbContext>(), services.GetRequiredService<IClock>(), objectId,
                claims.FindFirstValue("email") ?? claims.FindFirstValue("preferred_username"), context.HttpContext.RequestAborted)
            : new SignInMatch(null, SignInProblem.Failed);

        if (match.User is null)
        {
            context.HandleResponse();
            context.Response.Redirect(ProblemAddress(match.Problem ?? SignInProblem.Failed));
            return;
        }

        context.Principal = SessionPrincipal.For(match.User);
    }

    /// <summary>Only an address inside this app, so the sign-in cannot be used to send someone elsewhere.</summary>
    public static string SafeReturnAddress(string? returnUrl) =>
        returnUrl is { Length: > 0 } url && url[0] == '/' && !url.StartsWith("//") && !url.StartsWith("/\\") ? url : "/";
}
