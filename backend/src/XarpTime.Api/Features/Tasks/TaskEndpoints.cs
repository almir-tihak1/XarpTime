using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Tasks;

namespace XarpTime.Api.Features.Tasks;

/// <summary><paramref name="MoreIsAtLeast"/>: there are at least <paramref name="More"/> more; counting stopped there.</summary>
public record TaskSearchResult(List<TaskHit> Items, int More, bool MoreIsAtLeast, string? FreeNumber);

public record TaskLevel(TaskHit? Node, List<TaskCrumb> Crumbs, List<TaskHit> Items, int More, bool IsOrderList);

public record NewOrderRequest(string Number);

/// <summary>Finding tasks to record time on. Everyone who is signed in may use these.</summary>
public static class TaskEndpoints
{
    public const int PickerMax = 60;
    public const int CountMax = 1000;

    public static void MapTasks(this IEndpointRouteBuilder app)
    {
        var tasks = app.MapGroup("/api/tasks").WithTags("Tasks").RequireAuthorization(Policies.Employee);
        tasks.MapGet("/search", Search);
        tasks.MapGet("/level", Level);
        tasks.MapPost("/orders", AddOrder);
    }

    /// <summary>
    /// By number path (100-12345-111, or its start) or by words found anywhere in the path ("blueriver development").
    /// With <paramref name="under"/>, only tasks below that task.
    /// </summary>
    private static async Task<Ok<TaskSearchResult>> Search(string? q, long? under, AppDbContext db, CancellationToken cancel)
    {
        var query = (q ?? "").Trim();
        if (query.Length == 0) return TypedResults.Ok(new TaskSearchResult([], 0, false, null));

        var parameters = new List<NpgsqlParameter>();
        string Param(object value)
        {
            parameters.Add(new NpgsqlParameter($"p{parameters.Count}", value));
            return $"@p{parameters.Count - 1}";
        }

        var where = new List<string> { "t.is_live", "t.parent_id is not null" };
        if (under is not null) where.Add($"{Param(under.Value)} = any(t.ancestor_ids)");
        string order;

        if (TaskText.IsNumberPath(query))
        {
            where.Add($"t.number_path like {Param(Like(query) + "%")}");
            where.Add("position('-' in t.number_path) > 0");
            order = $"(t.number_path = {Param(query)}) desc, cardinality(t.ancestor_ids), length(t.number_path), t.number_path";
        }
        else
        {
            var words = TaskText.Words(query);
            var own = new List<string>();
            foreach (var word in words)
            {
                var pattern = Param("%" + Like(word) + "%");
                // The trigram index only helps from three letters on. For one or two it matches every row and
                // reading the table straight through is twice as fast, so the index is kept out of it.
                where.Add(word.Length >= 3 ? $"t.search_text like {pattern}" : $"(t.search_text || '') like {pattern}");
                own.Add($"t.own_text like {pattern}");
            }
            // Only what can be booked, or what leads to something that can.
            where.Add("(t.is_bookable or exists (select 1 from tasks c where c.parent_id = t.id and c.is_live))");
            var first = words[0];
            order = $"""
                case when lower(t.number) = {Param(first)} then 0
                     when lower(t.number) like {Param(Like(first) + "%")} then 1
                     when {string.Join(" and ", own)} then 2
                     else 3 end,
                cardinality(t.ancestor_ids), length(t.number_path), t.number_path, t.name
                """;
        }

        // Only fixed SQL pieces are joined here; everything typed goes in as parameters.
        var filter = string.Join(" and ", where);
        var select = $"select t.*, t.xmin from tasks t where {filter} order by {order} limit {PickerMax}";
        // Counting stops at CountMax: past that, "keep typing" says enough, and counting 100 000 rows is slow.
        var count = $"select count(*)::int as \"Value\" from (select 1 from tasks t where {filter} limit {CountMax}) c";
        var found = await db.Tasks.FromSqlRaw(select, [.. parameters]).AsNoTracking().ToListAsync(cancel);
        var total = found.Count < PickerMax
            ? found.Count
            : await db.Database.SqlQueryRaw<int>(count, [.. parameters.Select(Clone)]).SingleAsync(cancel);

        var freeNumber = TaskText.IsOrderNumber(query) && await CanTypeOrderAsync(db, query, under, cancel) ? query : null;
        return TypedResults.Ok(new TaskSearchResult(
            await TaskTree.ToHitsAsync(db, found, cancel), total - found.Count, total >= CountMax, freeNumber));
    }

    /// <summary>The tasks directly under one task, or the top-level tasks.</summary>
    private static async Task<Results<Ok<TaskLevel>, NotFound>> Level(long? parent, AppDbContext db, CancellationToken cancel)
    {
        WorkTask? node = null;
        if (parent is not null)
        {
            node = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.Id == parent && t.IsLive, cancel);
            if (node is null) return TypedResults.NotFound();
        }

        var children = db.Tasks.AsNoTracking().Where(t => t.ParentId == parent && t.IsLive);
        var total = await children.CountAsync(cancel);
        var items = await children.InListOrder(node?.IsOrderList ?? false).Take(PickerMax).ToListAsync(cancel);
        var hits = await TaskTree.ToHitsAsync(db, node is null ? items : [node, .. items], cancel);
        return TypedResults.Ok(new TaskLevel(
            node is null ? null : hits[0],
            await TaskTree.CrumbsAsync(db, node, cancel),
            node is null ? hits : hits[1..],
            total - items.Count,
            node?.IsOrderList ?? false));
    }

    /// <summary>
    /// An order number that is not in the list yet. Work goes on, and an admin sees the order under "to check".
    /// Typing a number that exists returns that order.
    /// </summary>
    private static async Task<Results<Ok<TaskHit>, ValidationProblem, ProblemHttpResult>> AddOrder(
        NewOrderRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var number = request.Number.Trim();
        if (!TaskText.IsOrderNumber(number) || number.Length > WorkTask.NumberMax) return ApiProblem.Invalid("number", "notAnOrderNumber");

        var list = await db.Tasks.Where(t => t.IsOrderList && t.IsLive).OrderBy(t => t.Id).FirstOrDefaultAsync(cancel);
        if (list is null) return ApiProblem.Conflict("noOrderList");

        var existing = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.ParentId == list.Id && t.Number == number, cancel);
        if (existing is not null)
        {
            return existing.IsLive
                ? TypedResults.Ok((await TaskTree.ToHitsAsync(db, [existing], cancel))[0])
                : ApiProblem.Conflict("orderClosed");
        }

        var actor = principal.UserId();
        var order = new WorkTask
        {
            ParentId = list.Id, Name = number, Number = number, IsBookable = true, NeedsReview = true,
            CreatedBy = actor, CreatedAt = clock.GetCurrentInstant(),
        };
        await using var transaction = await db.Database.BeginTransactionAsync(cancel);
        db.Tasks.Add(order);
        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Conflict("numberTaken"); // someone typed the same number at the same moment
        }
        db.Record(clock, actor, "task", order.Id, "create", null, TaskAdminEndpoints.Snapshot(order));
        await db.SaveChangesAsync(cancel);
        await TaskTree.RebuildAsync(db, order.Id, cancel);
        await transaction.CommitAsync(cancel);

        var saved = await db.Tasks.AsNoTracking().SingleAsync(t => t.Id == order.Id, cancel);
        return TypedResults.Ok((await TaskTree.ToHitsAsync(db, [saved], cancel))[0]);
    }

    /// <summary>The number is not an order yet, and the person is looking among orders (or everywhere).</summary>
    private static async Task<bool> CanTypeOrderAsync(AppDbContext db, string number, long? under, CancellationToken cancel)
    {
        var list = await db.Tasks.AsNoTracking().Where(t => t.IsOrderList && t.IsLive).OrderBy(t => t.Id).FirstOrDefaultAsync(cancel);
        if (list is null) return false;
        if (under is not null && under != list.Id)
        {
            var scope = await db.Tasks.AsNoTracking().SingleOrDefaultAsync(t => t.Id == under, cancel);
            if (scope is null || !scope.AncestorIds.Contains(list.Id)) return false;
        }
        return !await db.Tasks.AnyAsync(t => t.ParentId == list.Id && t.Number == number, cancel);
    }

    private static string Like(string text) => text.Replace(@"\", @"\\").Replace("%", @"\%").Replace("_", @"\_");

    private static NpgsqlParameter Clone(NpgsqlParameter parameter) => new(parameter.ParameterName, parameter.Value);
}
