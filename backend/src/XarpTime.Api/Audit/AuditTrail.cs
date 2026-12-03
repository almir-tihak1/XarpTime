using System.Text.Json;
using System.Text.Json.Serialization;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using XarpTime.Api.Data;
using XarpTime.Core.Audit;

namespace XarpTime.Api.Audit;

public static class AuditTrail
{
    /// <summary>As the API writes JSON: kinds and states as words, so the history reads without a key.</summary>
    private static readonly JsonSerializerOptions Json = new JsonSerializerOptions(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    }.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);

    /// <summary>Adds a history row. It is saved together with the change, so there is never a change without its row.</summary>
    public static void Record(
        this AppDbContext db, IClock clock, Guid actor, string entity, object entityId, string action,
        object? old, object? @new, Guid? subject = null, string? reason = null) =>
        db.AuditLog.Add(new AuditEntry
        {
            At = clock.GetCurrentInstant(),
            ActorId = actor,
            SubjectUserId = subject,
            Entity = entity,
            EntityId = entityId.ToString()!,
            Action = action,
            Old = old is null ? null : JsonSerializer.SerializeToDocument(old, Json),
            New = @new is null ? null : JsonSerializer.SerializeToDocument(@new, Json),
            Reason = reason,
        });
}
