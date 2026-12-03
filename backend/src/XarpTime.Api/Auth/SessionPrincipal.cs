using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.Cookies;
using XarpTime.Core.Users;

namespace XarpTime.Api.Auth;

public static class SessionPrincipal
{
    public static ClaimsPrincipal For(User user) => new(new ClaimsIdentity(
        [
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim(ClaimTypes.Name, user.DisplayName),
            new Claim(ClaimTypes.Role, user.Role.ToString()),
        ],
        CookieAuthenticationDefaults.AuthenticationScheme));

    /// <summary>The signed-in person. Endpoints take the person from here, never from the request.</summary>
    public static Guid UserId(this ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? throw new InvalidOperationException("No signed-in user."));
}
