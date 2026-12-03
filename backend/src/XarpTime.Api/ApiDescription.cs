using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using NodaTime;

namespace XarpTime.Api;

/// <summary>Describes NodaTime values as the text they are sent as, so the generated React types are right.</summary>
public static class ApiDescription
{
    public static void DescribeNodaTime(this OpenApiOptions options) => options.AddSchemaTransformer((schema, context, _) =>
    {
        var type = Nullable.GetUnderlyingType(context.JsonTypeInfo.Type) ?? context.JsonTypeInfo.Type;
        if (FormatOf(type) is { } format)
        {
            schema.Type = JsonSchemaType.String;
            schema.Format = format;
        }
        // A list of dates loses its item type otherwise.
        else if (ItemOf(type) is { } item && FormatOf(item) is { } itemFormat)
        {
            schema.Items = new OpenApiSchema { Type = JsonSchemaType.String, Format = itemFormat };
        }
        return Task.CompletedTask;
    });

    /// <summary>A LocalDateTime is a date and time on the company clock without a zone, like 2026-12-03T08:30:00.</summary>
    private static string? FormatOf(Type type) =>
        type == typeof(LocalDate) ? "date"
        : type == typeof(Instant) ? "date-time"
        : type == typeof(LocalDateTime) ? "local-date-time"
        : null;

    private static Type? ItemOf(Type type)
    {
        if (type.IsArray) return type.GetElementType();
        var list = type.IsGenericType && type.GetGenericTypeDefinition() == typeof(IEnumerable<>)
            ? type
            : type.GetInterfaces().FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IEnumerable<>));
        return list?.GetGenericArguments()[0];
    }
}
