using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Tasks;

namespace XarpTime.Api.Tests;

[Collection(ApiCollection.Name)]
public class TaskImportTests(ApiFixture api)
{
    private static readonly Instant Now = Instant.FromUtc(2026, 12, 3, 12, 0);

    /// <summary>Shaped like the prototype's tasks.js, with made-up names.</summary>
    private static string Export(string orderRows, string supportName = "Support") => $$"""
        window.TIMR_TASKS = [
          {"id":"c:acme-gmbh","n":"Acme GmbH","b":0},
          {"id":"c:firma","n":" Firma ","b":1},
          {"id":"t:support","p":"c:firma","n":"{{supportName}}","b":1,"no":"Support"}
        ];
        window.TIMR_ACME_ROOT = 500;
        window.TIMR_ACME = [{{orderRows}}];
        """;

    private const string Orders = """[1001,500,"Auftrag A",0,"100"],[1002,1001,"Entwicklung",1,"12345"],[1003,500,"Auftrag B",1,"101"]""";

    [Fact]
    public void The_export_file_is_read_with_names_trimmed()
    {
        var export = TaskImport.Read(Export(Orders));
        Assert.Equal(3, export.Tasks.Count);
        Assert.Equal("Firma", export.Tasks[1].Name);
        Assert.Equal("c:acme-gmbh", export.OrderListKey);
        Assert.Equal(500, export.OrderRoot);
        Assert.Equal(new ExportRow(1002, 1001, "Entwicklung", true, "12345"), export.Orders[1]);
    }

    [Fact]
    public void An_export_whose_order_list_has_no_client_is_refused()
    {
        Assert.Throws<FormatException>(() => TaskImport.Read(Export(Orders).Replace("c:acme-gmbh", "c:other-gmbh")));
    }

    [Fact]
    public async Task Importing_twice_changes_nothing_and_later_exports_rename_and_switch_off()
    {
        await using var db = await api.FreshDatabaseAsync();

        var first = await TaskImport.RunAsync(db, TaskImport.Read(Export(Orders)), Now, default);
        Assert.Equal(new ImportReport(6, 0, 0), first);

        var client = await db.Tasks.AsNoTracking().SingleAsync(t => t.SourceKey == "c:acme-gmbh");
        Assert.True(client.IsOrderList);
        Assert.False(client.IsBookable);
        Assert.False((await db.Tasks.AsNoTracking().SingleAsync(t => t.SourceKey == "c:firma")).IsBookable);
        var activity = await db.Tasks.AsNoTracking().SingleAsync(t => t.TimrId == 1002);
        Assert.Equal("100-12345", activity.NumberPath);
        Assert.Equal([client.Id, (await db.Tasks.AsNoTracking().SingleAsync(t => t.TimrId == 1001)).Id], activity.AncestorIds);

        db.ChangeTracker.Clear();
        Assert.Equal(new ImportReport(0, 0, 0), await TaskImport.RunAsync(db, TaskImport.Read(Export(Orders)), Now, default));

        // Order B is gone from Timr and Support has a new name.
        db.ChangeTracker.Clear();
        var later = Export("""[1001,500,"Auftrag A",0,"100"],[1002,1001,"Entwicklung",1,"12345"]""", "Podrška");
        Assert.Equal(new ImportReport(0, 1, 1), await TaskImport.RunAsync(db, TaskImport.Read(later), Now, default));
        Assert.Equal("Podrška", (await db.Tasks.AsNoTracking().SingleAsync(t => t.SourceKey == "t:support")).Name);
        var gone = await db.Tasks.AsNoTracking().SingleAsync(t => t.TimrId == 1003);
        Assert.False(gone.IsActive);
        Assert.False(gone.IsLive);
    }

    [Fact]
    public async Task An_export_with_a_missing_parent_is_refused()
    {
        await using var db = await api.FreshDatabaseAsync();
        var broken = TaskImport.Read(Export("""[1002,1001,"Entwicklung",1,"12345"]"""));
        await Assert.ThrowsAsync<FormatException>(() => TaskImport.RunAsync(db, broken, Now, default));
        Assert.Equal(0, await db.Tasks.CountAsync());
    }

    [Fact]
    public async Task A_file_that_is_not_a_Timr_export_is_refused()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        foreach (var text in new[] { "hello", "window.TIMR_TASKS = [{\"id\":1}];", Export("""[1002,1001,"Entwicklung",1,"12345"]""") })
        {
            var response = await admin.PostAsync("/api/admin/tasks/import", new StringContent(text, System.Text.Encoding.UTF8, "text/plain"));
            Assert.Equal(System.Net.HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Contains("notAnExport", await response.Content.ReadAsStringAsync());
        }
    }
}
