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
        var format = type == typeof(LocalDate) ? "date" : type == typeof(Instant) ? "date-time" : null;
        if (format is not null)
        {
            schema.Type = JsonSchemaType.String;
            schema.Format = format;
        }
        return Task.CompletedTask;
    });
}
