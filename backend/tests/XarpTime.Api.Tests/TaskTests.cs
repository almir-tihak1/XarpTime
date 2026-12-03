using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Tasks;

namespace XarpTime.Api.Tests;

[Collection(ApiCollection.Name)]
public class TaskTests(ApiFixture api)
{
    /// <summary>A word no other test uses, so searches only find this test's tasks.</summary>
    private static string Word() => "w" + Guid.NewGuid().ToString("n")[..10];

    private static string Number() => Random.Shared.Next(100_000, 999_999).ToString();

    private static async Task<AdminTask> Add(HttpClient admin, long? parent, string name, string? number = null, bool bookable = true)
    {
        var response = await admin.PostAsJsonAsync("/api/admin/tasks", new { parentId = parent, name, number, isBookable = bookable });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<AdminTask>(ApiFixture.Json))!;
    }

    private static async Task<TaskSearchResult> Search(HttpClient client, string q, long? under = null) =>
        (await client.GetFromJsonAsync<TaskSearchResult>(
            $"/api/tasks/search?q={Uri.EscapeDataString(q)}{(under is null ? "" : $"&under={under}")}", ApiFixture.Json))!;

    private static Task<HttpResponseMessage> Change(HttpClient admin, AdminTask task, Action<Dictionary<string, object?>>? edit = null)
    {
        var body = new Dictionary<string, object?>
        {
            ["name"] = task.Name, ["number"] = task.Number, ["isBookable"] = task.IsBookable,
            ["isActive"] = task.IsActive, ["needsReview"] = task.NeedsReview, ["version"] = task.Version,
        };
        edit?.Invoke(body);
        return admin.PutAsJsonAsync($"/api/admin/tasks/{task.Id}", body);
    }

    [Fact]
    public async Task Tasks_are_found_by_number_path_and_by_words_anywhere_in_the_path()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var word = Word();
        var (n1, n2) = (Number(), Number());
        var company = await Add(admin, null, $"Kunde {word}");
        var order = await Add(admin, company.Id, "Produktion", n1);
        var activity = await Add(admin, order.Id, "Development", n2);
        Assert.Equal($"{n1}-{n2}", activity.NumberPath);

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        var byPath = await Search(employee, $"{n1}-{n2}");
        Assert.Equal(activity.Id, byPath.Items[0].Id);
        Assert.Equal($"Kunde {word} › Produktion", byPath.Items[0].Path);

        var byStart = await Search(employee, $"{n1}-");
        Assert.Contains(byStart.Items, hit => hit.Id == activity.Id);

        // Words from different levels: the company's name and the activity's name.
        var byWords = await Search(employee, $"{word.ToUpperInvariant()} development");
        Assert.Equal([activity.Id], byWords.Items.Select(hit => hit.Id));

        // A number puts its own task first.
        var byNumber = await Search(employee, n2);
        Assert.Equal(activity.Id, byNumber.Items[0].Id);
    }

    [Fact]
    public async Task Search_ignores_case_and_the_marks_on_letters()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var word = Word();
        var company = await Add(admin, null, $"Firma {word}");
        var task = await Add(admin, company.Id, "Ćevapi Straße Đurđa");

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Equal(task.Id, (await Search(employee, $"{word} cevapi strasse durda")).Items.Single().Id);
        Assert.Equal(task.Id, (await Search(employee, $"{word} ĆEVAPI")).Items.Single().Id);
    }

    [Fact]
    public async Task Search_within_a_task_finds_only_what_is_under_it()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var word = Word();
        var company = await Add(admin, null, $"Firma {word}");
        var first = await Add(admin, company.Id, "Prvi");
        var second = await Add(admin, company.Id, "Drugi");
        var inFirst = await Add(admin, first.Id, "Testiranje");
        await Add(admin, second.Id, "Testiranje");

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Equal(2, (await Search(employee, $"{word} testiranje")).Items.Count);
        Assert.Equal([inFirst.Id], (await Search(employee, "testiranje", first.Id)).Items.Select(hit => hit.Id));
    }

    [Fact]
    public async Task Switching_off_a_task_hides_everything_under_it_but_admins_still_see_it()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var word = Word();
        var company = await Add(admin, null, $"Firma {word}");
        var order = await Add(admin, company.Id, "Nalog", Number());
        var task = await Add(admin, order.Id, "Rad");

        var off = await Change(admin, order, body => body["isActive"] = false);
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Empty((await Search(employee, $"{word} rad")).Items);
        Assert.Equal(HttpStatusCode.NotFound, (await employee.GetAsync($"/api/tasks/level?parent={order.Id}")).StatusCode);
        var level = (await employee.GetFromJsonAsync<TaskLevel>($"/api/tasks/level?parent={company.Id}", ApiFixture.Json))!;
        Assert.Empty(level.Items);

        var adminLevel = (await admin.GetFromJsonAsync<AdminTaskLevel>($"/api/admin/tasks?parent={company.Id}&inactive=true", ApiFixture.Json))!;
        var shown = Assert.Single(adminLevel.Items);
        Assert.False(shown.IsActive);
        Assert.Empty((await admin.GetFromJsonAsync<AdminTaskLevel>($"/api/admin/tasks?parent={company.Id}", ApiFixture.Json))!.Items);

        // Back on: the task under it can be found again.
        var reloaded = (await admin.GetFromJsonAsync<AdminTaskLevel>($"/api/admin/tasks?parent={company.Id}&inactive=true", ApiFixture.Json))!.Items[0];
        Assert.Equal(HttpStatusCode.OK, (await Change(admin, reloaded, body => body["isActive"] = true)).StatusCode);
        Assert.Equal([task.Id], (await Search(employee, $"{word} rad")).Items.Select(hit => hit.Id));
    }

    [Fact]
    public async Task Renaming_a_task_updates_the_search_text_of_everything_under_it()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var (oldWord, newWord) = (Word(), Word());
        var company = await Add(admin, null, $"Firma {oldWord}");
        var task = await Add(admin, company.Id, "Rad");

        Assert.Equal(HttpStatusCode.OK, (await Change(admin, company, body => body["name"] = $"Firma {newWord}")).StatusCode);

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Empty((await Search(employee, oldWord)).Items);
        Assert.Equal([task.Id], (await Search(employee, newWord)).Items.Select(hit => hit.Id));
    }

    [Fact]
    public async Task A_number_can_be_used_only_once_under_the_same_task()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}");
        var number = Number();
        await Add(admin, company.Id, "Prvi", number);

        var response = await admin.PostAsJsonAsync("/api/admin/tasks", new { parentId = company.Id, name = "Drugi", number, isBookable = true });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("numberTaken", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("", "12345")]
    [InlineData("Rad", "600-41")]
    [InlineData("Rad", "600 41")]
    public async Task Tasks_need_a_name_and_numbers_cannot_contain_dashes_or_spaces(string name, string number)
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}");
        var response = await admin.PostAsJsonAsync("/api/admin/tasks", new { parentId = company.Id, name, number, isBookable = true });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_change_based_on_an_old_version_is_refused()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}");
        var task = await Add(admin, company.Id, "Rad");

        Assert.Equal(HttpStatusCode.OK, (await Change(admin, task, body => body["name"] = "Prva izmjena")).StatusCode);
        var stale = await Change(admin, task, body => body["name"] = "Druga izmjena");

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("changedMeanwhile", await stale.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Top_level_tasks_are_never_bookable()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}", bookable: true);
        Assert.False(company.IsBookable);
    }

    [Fact]
    public async Task Employees_can_search_but_cannot_change_tasks()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}");
        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);

        Assert.Equal(HttpStatusCode.OK, (await employee.GetAsync("/api/tasks/search?q=firma")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await employee.PostAsJsonAsync("/api/admin/tasks", new { parentId = company.Id, name = "X", isBookable = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Change(employee, company, body => body["name"] = "X")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await employee.GetAsync("/api/admin/tasks/review")).StatusCode);
    }

    [Fact]
    public async Task Every_change_is_in_the_history_and_the_history_cannot_be_changed()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var company = await Add(admin, null, $"Firma {Word()}");
        await Change(admin, company, body => body["name"] = "Novo ime");

        await api.InDatabase(async db =>
        {
            var rows = await db.AuditLog.Where(e => e.Entity == "task" && e.EntityId == company.Id.ToString()).OrderBy(e => e.Id).ToListAsync();
            Assert.Equal(["create", "update"], rows.Select(r => r.Action));
            Assert.Equal(company.Name, rows[1].Old!.RootElement.GetProperty("name").GetString());
            Assert.Equal("Novo ime", rows[1].New!.RootElement.GetProperty("name").GetString());

            var id = rows[0].Id;
            await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlAsync($"update audit_log set action = 'x' where id = {id}"));
            await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlAsync($"delete from audit_log where id = {id}"));
        });
    }

    [Fact]
    public async Task An_order_number_that_is_not_in_the_list_can_be_typed_and_waits_for_review()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var list = await OrderListAsync(admin);
        var number = Random.Shared.Next(10_000_000, 99_999_999).ToString();

        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Equal(number, (await Search(employee, number)).FreeNumber);

        var typed = await employee.PostAsJsonAsync("/api/tasks/orders", new { number });
        Assert.Equal(HttpStatusCode.OK, typed.StatusCode);
        var order = (await typed.Content.ReadFromJsonAsync<TaskHit>(ApiFixture.Json))!;
        Assert.True(order.IsBookable);

        // Now it exists: offered as a task, not as a new number, and typing it again gives the same order.
        var again = await Search(employee, number);
        Assert.Null(again.FreeNumber);
        Assert.Equal(order.Id, again.Items[0].Id);
        var twice = (await (await employee.PostAsJsonAsync("/api/tasks/orders", new { number })).Content.ReadFromJsonAsync<TaskHit>(ApiFixture.Json))!;
        Assert.Equal(order.Id, twice.Id);

        var review = (await admin.GetFromJsonAsync<List<ReviewTask>>("/api/admin/tasks/review", ApiFixture.Json))!;
        var waiting = Assert.Single(review, r => r.Id == order.Id);
        Assert.Equal("Dev Zaposleni", waiting.CreatedBy);
        Assert.Equal(list.Id, waiting.ParentId);

        // The admin gives it a proper name, and it is no longer waiting.
        var loaded = (await admin.GetFromJsonAsync<AdminTask>($"/api/admin/tasks/{order.Id}", ApiFixture.Json))!;
        Assert.True(loaded.NeedsReview);
        Assert.False(loaded.FromTimr);
        var checkedOrder = await Change(admin, loaded, body => { body["name"] = "Kunde Sales"; body["needsReview"] = false; });
        Assert.Equal(HttpStatusCode.OK, checkedOrder.StatusCode);
        review = (await admin.GetFromJsonAsync<List<ReviewTask>>("/api/admin/tasks/review", ApiFixture.Json))!;
        Assert.DoesNotContain(review, r => r.Id == order.Id);
        Assert.Equal(HttpStatusCode.NotFound, (await admin.GetAsync("/api/admin/tasks/999999999")).StatusCode);
    }

    [Fact]
    public async Task Only_order_numbers_can_be_typed()
    {
        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        var response = await employee.PostAsJsonAsync("/api/tasks/orders", new { number = "12" });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Orders_are_listed_newest_first()
    {
        var admin = await api.SignedInAs(DevSeed.AdminEmail);
        var list = await OrderListAsync(admin);
        var employee = await api.SignedInAs(DevSeed.EmployeeEmail);
        var level = (await employee.GetFromJsonAsync<TaskLevel>($"/api/tasks/level?parent={list.Id}", ApiFixture.Json))!;
        Assert.True(level.IsOrderList);
        var numbers = level.Items.Where(i => i.Number is not null && i.Number.All(char.IsDigit)).Select(i => long.Parse(i.Number!)).ToList();
        Assert.Equal(numbers.OrderDescending(), numbers);
    }

    /// <summary>The one list of orders (like Acme GmbH), made once for the whole test run.</summary>
    private async Task<AdminTask> OrderListAsync(HttpClient admin)
    {
        AdminTask? list = null;
        await api.InDatabase(async db =>
        {
            var existing = await db.Tasks.FirstOrDefaultAsync(t => t.IsOrderList);
            if (existing is not null)
            {
                list = new AdminTask(existing.Id, null, null, existing.Name, "", false, true, true, false, true, false, 0, existing.Version);
            }
        });
        if (list is not null) return list;

        var created = await Add(admin, null, "Nalozi za test");
        await api.InDatabase(async db =>
        {
            var task = await db.Tasks.SingleAsync(t => t.Id == created.Id);
            task.IsOrderList = true;
            await db.SaveChangesAsync();
        });
        foreach (var number in new[] { "100100", "300300", "200200" }) await Add(admin, created.Id, "Nalog " + number, number);
        return created;
    }
}
