using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;

namespace XarpTime.Api.Features.Admin;

/// <summary>
/// One change in the history. <paramref name="Person"/>: whose data changed. <paramref name="Old"/> and
/// <paramref name="New"/> are what the thing looked like before and after, as stored at the time.
/// </summary>
public record HistoryRow(
    long Id, Instant At, string Actor, Guid? PersonId, string? Person, string Entity, string EntityId, string Action,
    JsonElement? Old, JsonElement? New, string? Reason);

/// <summary>A page of the history. <paramref name="Tasks"/> names the tasks its rows point at, by id.</summary>
public record HistoryPage(int Total, int Page, int PageSize, List<HistoryRow> Rows, Dictionary<long, string> Tasks);

/// <summary>The history of changes, newest first, for admins. Nothing in it can be changed or deleted.</summary>
public static class HistoryEndpoints
{
    public const int PageSize = 25;

    /// <summary>What the history has rows about.</summary>
    public static readonly IReadOnlySet<string> Entities = new HashSet<string> { "time", "absence", "month", "person", "settings", "task", "check" };

    public static void MapHistory(this IEndpointRouteBuilder app) =>
        app.MapGroup("/api/admin/history").WithTags("Admin").RequireAuthorization(Policies.Admin).MapGet("/", List);

    /// <summary>Optionally only about one person, or only one kind of thing.</summary>
    private static async Task<Results<Ok<HistoryPage>, ValidationProblem>> List(
        Guid? person, string? entity, int? page, AppDbContext db, CancellationToken cancel)
    {
        if (entity is not null && !Entities.Contains(entity)) return ApiProblem.Invalid("entity", "invalid");
        var rows = db.AuditLog.AsNoTracking().AsQueryable();
        if (person is not null) rows = rows.Where(r => r.SubjectUserId == person);
        if (entity is not null) rows = rows.Where(r => r.Entity == entity);

        var total = await rows.CountAsync(cancel);
        var pages = Math.Max(1, (total + PageSize - 1) / PageSize);
        var shown = Math.Clamp(page ?? 1, 1, pages);
        var entries = await rows.OrderByDescending(r => r.Id).Skip((shown - 1) * PageSize).Take(PageSize).ToListAsync(cancel);
        var ids = entries.Select(e => e.ActorId).Concat(entries.Select(e => e.SubjectUserId).OfType<Guid>()).Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
        var taskIds = entries.SelectMany(e => new[] { e.Old, e.New }).OfType<JsonDocument>().SelectMany(TaskIds).Distinct().ToList();
        var tasks = (await db.Tasks.AsNoTracking().Where(t => taskIds.Contains(t.Id)).Select(t => new { t.Id, t.Name, t.NumberPath }).ToListAsync(cancel))
            .ToDictionary(t => t.Id, t => t.NumberPath.Length == 0 ? t.Name : $"{t.Name} · {t.NumberPath}");

        return TypedResults.Ok(new HistoryPage(total, shown, PageSize, [.. entries.Select(e => new HistoryRow(
            e.Id, e.At, names.GetValueOrDefault(e.ActorId) ?? "?", e.SubjectUserId,
            e.SubjectUserId is { } subject ? names.GetValueOrDefault(subject) : null,
            e.Entity, e.EntityId, e.Action, e.Old?.RootElement.Clone(), e.New?.RootElement.Clone(), e.Reason))], tasks));
    }

    /// <summary>The tasks a stored snapshot points at: the task of an entry, or the parent of a task.</summary>
    private static IEnumerable<long> TaskIds(JsonDocument snapshot)
    {
        if (snapshot.RootElement.ValueKind != JsonValueKind.Object) yield break;
        foreach (var field in (string[])["taskId", "parentId"])
        {
            if (snapshot.RootElement.TryGetProperty(field, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var id))
                yield return id;
        }
    }
}
