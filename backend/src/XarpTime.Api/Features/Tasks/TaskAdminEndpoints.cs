using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Tasks;

namespace XarpTime.Api.Features.Tasks;

public record AdminTask(
    long Id, long? ParentId, string? Number, string Name, string NumberPath, bool IsBookable, bool IsActive, bool IsLive,
    bool NeedsReview, bool IsOrderList, bool FromTimr, int Children, uint Version);

public record AdminTaskLevel(AdminTask? Node, List<TaskCrumb> Crumbs, List<AdminTask> Items, int Total);

public record ReviewTask(long Id, long ParentId, string? Number, string Name, string Path, string? CreatedBy, Instant CreatedAt);

public record NewTaskRequest(long? ParentId, string Name, string? Number, bool IsBookable);

public record ChangeTaskRequest(string Name, string? Number, bool IsBookable, bool IsActive, bool NeedsReview, uint Version);

/// <summary>What a task looked like before and after a change, for the history.</summary>
public record TaskSnapshot(long? ParentId, string Name, string? Number, bool IsBookable, bool IsActive, bool NeedsReview);

/// <summary>Adding and changing tasks. Only admins.</summary>
public static class TaskAdminEndpoints
{
    public const int LevelMax = 100;

    public static void MapTaskAdmin(this IEndpointRouteBuilder app)
    {
        var tasks = app.MapGroup("/api/admin/tasks").WithTags("Admin").RequireAuthorization(Policies.Admin);
        tasks.MapGet("", Level);
        tasks.MapGet("/review", ToReview);
        tasks.MapGet("/{id:long}", Get);
        tasks.MapPost("", Add);
        tasks.MapPut("/{id:long}", Change);
        tasks.MapPost("/import", Import);
    }

    /// <summary>The largest Timr export accepted. Today's is 4.5 MB.</summary>
    public const int ImportMaxBytes = 50 * 1024 * 1024;

    /// <summary>
    /// A fresh export from Timr (the prototype's tasks.js), sent as plain text. Known tasks are updated, new ones
    /// added, and imported tasks missing from the export are switched off. The command line does the same, but the
    /// published database cannot be reached from outside, so admins send the file here.
    /// </summary>
    private static async Task<Results<Ok<ImportReport>, ValidationProblem>> Import(
        HttpContext context, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (context.Request.ContentLength > ImportMaxBytes) return ApiProblem.Invalid("file", "tooLarge");
        if (context.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = ImportMaxBytes;
        }

        string text;
        using (var reader = new StreamReader(context.Request.Body))
        {
            text = await reader.ReadToEndAsync(cancel);
        }

        TaskExport export;
        try
        {
            export = TaskImport.Read(text);
        }
        catch (Exception problem) when (problem is not OperationCanceledException)
        {
            return ApiProblem.Invalid("file", "notAnExport");
        }

        ImportReport report;
        try
        {
            report = await TaskImport.RunAsync(db, export, clock.GetCurrentInstant(), cancel);
        }
        catch (FormatException)
        {
            // A task whose parent is missing, or no client with the list of orders: nothing was saved.
            return ApiProblem.Invalid("file", "notAnExport");
        }

        db.Record(clock, principal.UserId(), "task", "timr", "imported", null, report);
        await db.SaveChangesAsync(cancel);
        return TypedResults.Ok(report);
    }

    public static TaskSnapshot Snapshot(WorkTask t) => new(t.ParentId, t.Name, t.Number, t.IsBookable, t.IsActive, t.NeedsReview);

    /// <summary>One level of the tree, with switched-off tasks if asked, filtered by words in the number or name.</summary>
    private static async Task<Results<Ok<AdminTaskLevel>, NotFound>> Level(
        long? parent, string? q, bool? inactive, AppDbContext db, CancellationToken cancel)
    {
        WorkTask? node = null;
        if (parent is not null)
        {
            node = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.Id == parent, cancel);
            if (node is null) return TypedResults.NotFound();
        }

        var level = db.Tasks.AsNoTracking().Where(t => t.ParentId == parent);
        if (inactive != true) level = level.Where(t => t.IsActive);
        foreach (var word in TaskText.Words(q ?? "")) level = level.Where(t => t.OwnText.Contains(word));

        var total = await level.CountAsync(cancel);
        var items = await ToAdminAsync(db, level.InListOrder(node?.IsOrderList ?? false).Take(LevelMax), cancel);
        var nodeItem = node is null ? null : (await ToAdminAsync(db, db.Tasks.AsNoTracking().Where(t => t.Id == node.Id), cancel))[0];
        return TypedResults.Ok(new AdminTaskLevel(nodeItem, await TaskTree.CrumbsAsync(db, node, cancel), items, total));
    }

    private static async Task<Results<Ok<AdminTask>, NotFound>> Get(long id, AppDbContext db, CancellationToken cancel)
    {
        var found = await ToAdminAsync(db, db.Tasks.AsNoTracking().Where(t => t.Id == id), cancel);
        return found.Count == 0 ? TypedResults.NotFound() : TypedResults.Ok(found[0]);
    }

    /// <summary>Order numbers people typed that were not in the list.</summary>
    private static async Task<Ok<List<ReviewTask>>> ToReview(AppDbContext db, CancellationToken cancel)
    {
        var tasks = await db.Tasks.AsNoTracking().Where(t => t.NeedsReview).OrderBy(t => t.CreatedAt).Take(LevelMax).ToListAsync(cancel);
        var hits = await TaskTree.ToHitsAsync(db, tasks, cancel);
        var creatorIds = tasks.Where(t => t.CreatedBy != null).Select(t => t.CreatedBy!.Value).Distinct().ToList();
        var creators = await db.Users.AsNoTracking().Where(u => creatorIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
        return TypedResults.Ok(tasks.Select((t, i) => new ReviewTask(
            t.Id, t.ParentId!.Value, t.Number, t.Name, hits[i].Path,
            t.CreatedBy is { } by && creators.TryGetValue(by, out var name) ? name : null, t.CreatedAt)).ToList());
    }

    private static async Task<Results<Ok<AdminTask>, ValidationProblem, ProblemHttpResult>> Add(
        NewTaskRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var name = request.Name.Trim();
        var number = WorkTask.CleanNumber(request.Number);
        if (Validate(name, number) is { } invalid) return invalid;

        if (request.ParentId is not null && !await db.Tasks.AnyAsync(t => t.Id == request.ParentId, cancel))
        {
            return ApiProblem.Invalid("parentId", "notFound");
        }

        var actor = principal.UserId();
        var task = new WorkTask
        {
            ParentId = request.ParentId, Name = name, Number = number,
            // Top-level tasks group work (a company, Internals); time goes on the tasks under them.
            IsBookable = request.ParentId is not null && request.IsBookable,
            CreatedBy = actor, CreatedAt = clock.GetCurrentInstant(),
        };

        await using var transaction = await db.Database.BeginTransactionAsync(cancel);
        db.Tasks.Add(task);
        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Conflict("numberTaken");
        }
        db.Record(clock, actor, "task", task.Id, "create", null, Snapshot(task));
        await db.SaveChangesAsync(cancel);
        await TaskTree.RebuildAsync(db, task.Id, cancel);
        await transaction.CommitAsync(cancel);

        return TypedResults.Ok((await ToAdminAsync(db, db.Tasks.AsNoTracking().Where(t => t.Id == task.Id), cancel))[0]);
    }

    private static async Task<Results<Ok<AdminTask>, NotFound, ValidationProblem, ProblemHttpResult>> Change(
        long id, ChangeTaskRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var name = request.Name.Trim();
        var number = WorkTask.CleanNumber(request.Number);
        if (Validate(name, number) is { } invalid) return invalid;

        var task = await db.Tasks.SingleOrDefaultAsync(t => t.Id == id, cancel);
        if (task is null) return TypedResults.NotFound();

        var before = Snapshot(task);
        db.Entry(task).Property(t => t.Version).OriginalValue = request.Version;
        task.Name = name;
        task.Number = number;
        task.IsBookable = task.ParentId is not null && request.IsBookable;
        task.IsActive = request.IsActive;
        task.NeedsReview = request.NeedsReview;
        var after = Snapshot(task);
        if (after == before) return TypedResults.Ok((await ToAdminAsync(db, db.Tasks.AsNoTracking().Where(t => t.Id == id), cancel))[0]);

        await using var transaction = await db.Database.BeginTransactionAsync(cancel);
        db.Record(clock, principal.UserId(), "task", task.Id, "update", before, after);
        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Conflict("numberTaken");
        }
        await TaskTree.RebuildAsync(db, task.Id, cancel);
        await transaction.CommitAsync(cancel);

        return TypedResults.Ok((await ToAdminAsync(db, db.Tasks.AsNoTracking().Where(t => t.Id == id), cancel))[0]);
    }

    private static ValidationProblem? Validate(string name, string? number)
    {
        if (name.Length == 0) return ApiProblem.Invalid("name", "required");
        if (name.Length > WorkTask.NameMax) return ApiProblem.Invalid("name", "tooLong");
        if (number is not null && !TaskText.IsValidNumber(number)) return ApiProblem.Invalid("number", "invalid");
        return null;
    }

    private static async Task<List<AdminTask>> ToAdminAsync(AppDbContext db, IQueryable<WorkTask> tasks, CancellationToken cancel) =>
        await tasks.Select(t => new AdminTask(
            t.Id, t.ParentId, t.Number, t.Name, t.NumberPath, t.IsBookable, t.IsActive, t.IsLive, t.NeedsReview, t.IsOrderList,
            t.TimrId != null || t.SourceKey != null,
            db.Tasks.Count(c => c.ParentId == t.Id),
            t.Version)).ToListAsync(cancel);
}
