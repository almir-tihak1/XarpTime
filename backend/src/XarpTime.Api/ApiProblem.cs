using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace XarpTime.Api;

/// <summary>Error answers with a short code the React app turns into a message in the person's language.</summary>
public static class ApiProblem
{
    public static ProblemHttpResult Conflict(string code) => Problem(StatusCodes.Status409Conflict, code);

    public static ProblemHttpResult Problem(int status, string code) =>
        TypedResults.Problem(statusCode: status, title: code, extensions: new Dictionary<string, object?> { ["code"] = code });

    public static ValidationProblem Invalid(string field, string code) =>
        TypedResults.ValidationProblem(new Dictionary<string, string[]> { [field] = [code] });

    public static bool IsUniqueViolation(this DbUpdateException error) =>
        error.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };

    /// <summary>The database refused a change to time or an absence in a month that is closed (a trigger).</summary>
    public static bool IsMonthClosed(this DbUpdateException error) =>
        error.InnerException is PostgresException { SqlState: PostgresErrorCodes.RaiseException, MessageText: "month_closed" };
}
