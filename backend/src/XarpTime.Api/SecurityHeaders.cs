using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Net.Http.Headers;

namespace XarpTime.Api;

/// <summary>
/// What the browser is told on every answer: run only this site's own scripts and styles, never show the app inside
/// another site's frame, and send no addresses of ours to other sites.
/// </summary>
public static class SecurityHeaders
{
    public const string ContentSecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    public static void UseSecurityHeaders(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        var headers = context.Response.Headers;
        headers.ContentSecurityPolicy = ContentSecurityPolicy;
        headers.XContentTypeOptions = "nosniff";
        headers.XFrameOptions = "DENY";
        headers["Referrer-Policy"] = "same-origin";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
        headers["Cross-Origin-Opener-Policy"] = "same-origin";
        await next();
    });
}

/// <summary>
/// The React app's files. Built files have the content's hash in their name, so the browser keeps them for a
/// year; the page itself is asked for fresh every time, so a new version arrives with the next visit.
/// </summary>
public static class AppFiles
{
    public static readonly StaticFileOptions Assets = new()
    {
        OnPrepareResponse = context =>
        {
            context.Context.Response.Headers.CacheControl = context.Context.Request.Path.StartsWithSegments("/assets")
                ? "public, max-age=31536000, immutable"
                : "no-cache";
        },
    };

    public static readonly StaticFileOptions Page = new()
    {
        OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache",
    };
}
