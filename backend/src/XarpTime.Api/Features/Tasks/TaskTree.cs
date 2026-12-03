using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using XarpTime.Api.Data;
using XarpTime.Core.Tasks;

namespace XarpTime.Api.Features.Tasks;

public record TaskCrumb(long Id, string? Number, string Name);

/// <summary>A task as the pickers show it.</summary>
public record TaskHit(long Id, string? Number, string Name, string NumberPath, string Path, bool IsBookable, bool HasChildren);

public static class TaskTree
{
    /// <summary>
    /// Fills in number paths, search texts, ancestors and "live" from the tree, for one task and everything under it,
    /// or for the whole tree. Only rows whose values change are written.
    /// </summary>
    public static async Task RebuildAsync(AppDbContext db, long? from, CancellationToken cancel)
    {
        var start = from is null ? "t.parent_id is null" : "t.id = @from";
        var sql = $"""
            with recursive tree as (
                select t.id,
                       (case when t.number is null then ''
                             when coalesce(pp.number_path, '') = '' then t.number
                             else pp.number_path || '-' || t.number end)::text as number_path,
                       o.own_text,
                       (case when pp.id is null then o.own_text else pp.search_text || ' ' || o.own_text end)::text as search_text,
                       (case when pp.id is null then array[]::bigint[] else pp.ancestor_ids || pp.id end) as ancestor_ids,
                       (coalesce(pp.is_live, true) and t.is_active) as is_live
                from tasks t
                left join tasks pp on pp.id = t.parent_id
                cross join lateral (select lower(unaccent(coalesce(t.number || ' ', '') || t.name))::text as own_text) o
                where {start}
                union all
                select c.id,
                       (case when c.number is null then ''
                             when p.number_path = '' then c.number
                             else p.number_path || '-' || c.number end)::text,
                       o.own_text,
                       (p.search_text || ' ' || o.own_text)::text,
                       p.ancestor_ids || p.id,
                       p.is_live and c.is_active
                from tasks c
                join tree p on c.parent_id = p.id
                cross join lateral (select lower(unaccent(coalesce(c.number || ' ', '') || c.name))::text as own_text) o
            )
            update tasks t
            set number_path = tree.number_path, own_text = tree.own_text, search_text = tree.search_text,
                ancestor_ids = tree.ancestor_ids, is_live = tree.is_live
            from tree
            where t.id = tree.id
              and (t.number_path, t.own_text, t.search_text, t.ancestor_ids, t.is_live)
                  is distinct from (tree.number_path, tree.own_text, tree.search_text, tree.ancestor_ids, tree.is_live)
            """;
        object[] parameters = from is null ? [] : [new NpgsqlParameter("from", from.Value)];
        await db.Database.ExecuteSqlRawAsync(sql, parameters, cancel);
    }

    /// <summary>The task itself and every task above it, top first.</summary>
    public static async Task<List<TaskCrumb>> CrumbsAsync(AppDbContext db, WorkTask? task, CancellationToken cancel)
    {
        if (task is null) return [];
        var ids = task.AncestorIds.Append(task.Id).ToList();
        var found = await db.Tasks.AsNoTracking().Where(t => ids.Contains(t.Id))
            .Select(t => new TaskCrumb(t.Id, t.Number, t.Name)).ToDictionaryAsync(c => c.Id, cancel);
        return ids.Where(found.ContainsKey).Select(id => found[id]).ToList();
    }

    /// <summary>Turns tasks into picker rows, with the names above each task and whether it has tasks under it.</summary>
    public static async Task<List<TaskHit>> ToHitsAsync(AppDbContext db, List<WorkTask> tasks, CancellationToken cancel)
    {
        var ancestorIds = tasks.SelectMany(t => t.AncestorIds).Distinct().ToList();
        var names = await db.Tasks.AsNoTracking().Where(t => ancestorIds.Contains(t.Id))
            .ToDictionaryAsync(t => t.Id, t => t.Name, cancel);
        var ids = tasks.Select(t => t.Id).ToList();
        var parents = await db.Tasks.AsNoTracking().Where(t => t.IsLive && t.ParentId != null && ids.Contains(t.ParentId.Value))
            .Select(t => t.ParentId!.Value).Distinct().ToListAsync(cancel);
        var withChildren = parents.ToHashSet();
        return tasks.Select(t => new TaskHit(
            t.Id, t.Number, t.Name, t.NumberPath,
            string.Join(" › ", t.AncestorIds.Where(names.ContainsKey).Select(id => names[id])),
            t.IsBookable && t.ParentId != null,
            withChildren.Contains(t.Id))).ToList();
    }

    /// <summary>
    /// Orders are listed newest first; everything else in number order, then by name.
    /// Numbers that are not plain digits ("Support") and tasks without a number come last.
    /// </summary>
    public static IQueryable<WorkTask> InListOrder(this IQueryable<WorkTask> tasks, bool newestFirst)
    {
        var numbered = tasks.OrderBy(t => t.Number == null ? 2 : Regex.IsMatch(t.Number, "^[0-9]+$") ? 0 : 1);
        return newestFirst
            ? numbered.ThenByDescending(t => t.Number!.Length).ThenByDescending(t => t.Number).ThenBy(t => t.Name)
            : numbered.ThenBy(t => t.Number!.Length).ThenBy(t => t.Number).ThenBy(t => t.Name);
    }
}
