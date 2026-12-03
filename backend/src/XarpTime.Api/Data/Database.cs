using Npgsql;

namespace XarpTime.Api.Data;

public static class Database
{
    /// <summary>
    /// The configured connection with PostgreSQL's JIT compiler switched off. JIT is meant for long reports;
    /// for this app's short queries it only adds a quarter of a second to broad task searches.
    /// </summary>
    public static string ConnectionString(IConfiguration configuration) =>
        new NpgsqlConnectionStringBuilder(configuration.GetConnectionString("Database")) { Options = "-c jit=off" }.ConnectionString;
}
