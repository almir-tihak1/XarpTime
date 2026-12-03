using System.Text.Json;
using NodaTime;

namespace XarpTime.Core.Audit;

/// <summary>One change in the history. The database refuses to change or delete these rows.</summary>
public class AuditEntry
{
    public const int ReasonMax = 500;

    public long Id { get; init; }

    public Instant At { get; init; }

    /// <summary>Who made the change.</summary>
    public Guid ActorId { get; init; }

    /// <summary>Whose data changed, when the change is about one person.</summary>
    public Guid? SubjectUserId { get; init; }

    public required string Entity { get; init; }

    public required string EntityId { get; init; }

    public required string Action { get; init; }

    public JsonDocument? Old { get; init; }

    public JsonDocument? New { get; init; }

    public string? Reason { get; init; }
}
