namespace XarpTime.Api.Auth;

/// <summary>
/// Protection against requests forged by other websites: every change must carry a header that a foreign
/// page cannot add without our permission. Works together with the SameSite cookie.
/// </summary>
public static class RequestHeaderGuard
{
    public const string HeaderName = "X-Xarp-Time";

    public static void UseRequestHeaderGuard(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        var method = context.Request.Method;
        var changesData = !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));
        if (changesData && !context.Request.Headers.ContainsKey(HeaderName))
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }
        await next();
    });
}
