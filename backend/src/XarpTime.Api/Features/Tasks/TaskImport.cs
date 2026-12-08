using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Data;
using XarpTime.Core.Tasks;

namespace XarpTime.Api.Features.Tasks;

/// <summary>A top-level task from the prototype's export, keyed by the prototype's id ("c:acme-gmbh", "t:internals/meetings").</summary>
public record ExportTask(string Key, string? ParentKey, string Name, bool Bookable, string? Number);

/// <summary>A row of the client's order tree: [timrId, parentTimrId, name, bookable, number].</summary>
public record ExportRow(long TimrId, long ParentTimrId, string Name, bool Bookable, string? Number);

/// <summary>
/// The top-level tasks, and the one client whose orders come in full: its key among the tasks, the Timr id of the
/// client itself, and the rows of its tree.
/// </summary>
public record TaskExport(List<ExportTask> Tasks, string OrderListKey, long OrderRoot, List<ExportRow> Orders);

public record ImportReport(int Added, int Updated, int SwitchedOff);

/// <summary>
/// Brings the Timr export (the prototype's tasks.js) into the database. Can run again with a fresh export:
/// known tasks are updated, new ones added, and imported tasks missing from the export are switched off.
/// Tasks added in this app are left alone.
/// <para>
/// The file names the client whose orders it lists in full: <c>window.TIMR_ACME_ROOT</c> holds the client's Timr id and
/// <c>window.TIMR_ACME</c> its tree, and the client is the top-level task <c>c:acme…</c> in <c>window.TIMR_TASKS</c>.
/// No client's name is written in the code.
/// </para>
/// </summary>
public static class TaskImport
{
    private static readonly Regex OrderListRoot = new(@"window\.TIMR_([A-Z0-9_]+)_ROOT\s*=", RegexOptions.CultureInvariant);

    public static TaskExport Read(string text)
    {
        JsonElement Value(string name)
        {
            var marker = $"window.{name} =";
            var at = text.IndexOf(marker, StringComparison.Ordinal);
            if (at < 0) throw new FormatException($"{name} is missing from the file.");
            // Each value runs until the next "window." line and ends with a semicolon.
            var start = at + marker.Length;
            var end = text.IndexOf("\nwindow.", start, StringComparison.Ordinal);
            var json = text[start..(end < 0 ? text.Length : end)].Trim().TrimEnd(';');
            return JsonDocument.Parse(json).RootElement;
        }

        static string? Text(JsonElement element, string property) =>
            element.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

        static bool Flag(JsonElement value) =>
            value.ValueKind == JsonValueKind.True || (value.ValueKind == JsonValueKind.Number && value.GetInt32() != 0);

        var tasks = Value("TIMR_TASKS").EnumerateArray().Select(t => new ExportTask(
            Text(t, "id")!, Text(t, "p"), Text(t, "n")!.Trim(),
            t.TryGetProperty("b", out var b) && Flag(b), WorkTask.CleanNumber(Text(t, "no")))).ToList();
        var lists = OrderListRoot.Matches(text);
        if (lists.Count != 1) throw new FormatException("The file must have exactly one TIMR_…_ROOT.");
        var list = lists[0].Groups[1].Value;
        var root = Value($"TIMR_{list}_ROOT").GetInt64();
        var rows = Value($"TIMR_{list}").EnumerateArray().Select(r => new ExportRow(
            r[0].GetInt64(), r[1].GetInt64(), r[2].GetString()!.Trim(), Flag(r[3]),
            WorkTask.CleanNumber(r[4].ValueKind == JsonValueKind.String ? r[4].GetString() : null))).ToList();

        // TIMR_ACME belongs to the top-level task c:acme or c:acme-…, such as c:acme-gmbh.
        var key = "c:" + list.ToLowerInvariant().Replace('_', '-');
        var clients = tasks.Where(t => t.ParentKey is null && (t.Key == key || t.Key.StartsWith(key + "-", StringComparison.Ordinal))).ToList();
        if (clients.Count != 1) throw new FormatException($"TIMR_TASKS must have exactly one top-level task {key} for TIMR_{list}.");
        return new TaskExport(tasks, clients[0].Key, root, rows);
    }

    public static async Task<ImportReport> RunAsync(AppDbContext db, TaskExport export, Instant now, CancellationToken cancel)
    {
        int added = 0, updated = 0;
        await using var transaction = await db.Database.BeginTransactionAsync(cancel);

        var byKey = await db.Tasks.Where(t => t.SourceKey != null).ToDictionaryAsync(t => t.SourceKey!, cancel);
        var byTimr = await db.Tasks.Where(t => t.TimrId != null).ToDictionaryAsync(t => t.TimrId!.Value, cancel);
        var touched = new HashSet<WorkTask>(ReferenceEqualityComparer.Instance);

        WorkTask Upsert(WorkTask? existing, Func<WorkTask> create, long? parentId, string name, string? number, bool bookable)
        {
            var task = existing ?? create();
            touched.Add(task);
            if (existing is null)
            {
                db.Tasks.Add(task);
                added++;
            }
            else if (task.ParentId != parentId || task.Name != name || task.Number != number || task.IsBookable != bookable)
            {
                updated++;
            }
            task.ParentId = parentId;
            task.Name = name;
            task.Number = number;
            task.IsBookable = bookable;
            return task;
        }

        // Parents first, one level at a time, so every child finds its parent's id.
        foreach (var level in Levels(export.Tasks, t => t.Key, t => t.ParentKey is null, t => t.ParentKey!))
        {
            foreach (var row in level)
            {
                var parentId = row.ParentKey is null ? (long?)null : byKey[row.ParentKey].Id;
                var task = Upsert(byKey.GetValueOrDefault(row.Key),
                    () => new WorkTask { Name = row.Name, SourceKey = row.Key, CreatedAt = now },
                    parentId, row.Name, row.Number, row.Bookable && parentId is not null);
                if (row.Key == export.OrderListKey)
                {
                    task.TimrId = export.OrderRoot;
                    task.IsOrderList = true;
                    byTimr[export.OrderRoot] = task;
                }
                byKey[row.Key] = task;
            }
            await db.SaveChangesAsync(cancel);
        }

        if (!byTimr.ContainsKey(export.OrderRoot)) throw new FormatException($"{export.OrderListKey} is missing from TIMR_TASKS.");
        foreach (var level in Levels(export.Orders, r => r.TimrId, r => r.ParentTimrId == export.OrderRoot, r => r.ParentTimrId))
        {
            foreach (var row in level)
            {
                var task = Upsert(byTimr.GetValueOrDefault(row.TimrId),
                    () => new WorkTask { Name = row.Name, TimrId = row.TimrId, CreatedAt = now },
                    byTimr[row.ParentTimrId].Id, row.Name, row.Number, row.Bookable);
                byTimr[row.TimrId] = task;
            }
            await db.SaveChangesAsync(cancel);
        }

        var missing = byKey.Values.Concat(byTimr.Values).Distinct().Where(t => !touched.Contains(t) && t.IsActive).ToList();
        foreach (var task in missing) task.IsActive = false;
        await db.SaveChangesAsync(cancel);

        await TaskTree.RebuildAsync(db, null, cancel);
        await transaction.CommitAsync(cancel);
        return new ImportReport(added, updated, missing.Count);
    }

    /// <summary>Groups rows by depth: top first. Rows whose parent is not in the export are an error.</summary>
    private static List<List<T>> Levels<T, TKey>(List<T> rows, Func<T, TKey> key, Func<T, bool> isTop, Func<T, TKey> parent)
        where TKey : notnull
    {
        var byKey = rows.ToDictionary(key);
        var depth = new Dictionary<TKey, int>();
        int Depth(T row)
        {
            var k = key(row);
            if (depth.TryGetValue(k, out var known)) return known;
            var d = isTop(row) ? 0 : byKey.TryGetValue(parent(row), out var up) ? Depth(up) + 1
                : throw new FormatException($"The parent of {k} is missing from the file.");
            depth[k] = d;
            return d;
        }
        return rows.GroupBy(Depth).OrderBy(g => g.Key).Select(g => g.ToList()).ToList();
    }
}
