using NodaTime;

namespace XarpTime.Core.Checks;

/// <summary>
/// A problem someone looked at and decided is fine, so it no longer counts. It is kept by its key, so it stays
/// ignored while it lasts; restoring it removes the row (both are in the history).
/// </summary>
public class IgnoredCheck
{
    public const int KeyMax = 100;

    /// <summary>The person whose time the problem is in.</summary>
    public Guid UserId { get; init; }

    public required string Key { get; init; }

    public Guid IgnoredBy { get; init; }

    public Instant IgnoredAt { get; init; }
}
