using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace XarpTime.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class Absences : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "vacation_days_per_year",
                table: "users",
                type: "numeric(4,1)",
                precision: 4,
                scale: 1,
                nullable: false,
                defaultValue: 25m);

            migrationBuilder.CreateTable(
                name: "absences",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    first_day = table.Column<LocalDate>(type: "date", nullable: false),
                    last_day = table.Column<LocalDate>(type: "date", nullable: false),
                    half_day = table.Column<bool>(type: "boolean", nullable: false),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    requested_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    decided_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_absences", x => x.id);
                    table.CheckConstraint("ck_absences_days", "last_day >= first_day");
                    table.CheckConstraint("ck_absences_half_day", "not half_day or (kind = 'Vacation' and first_day = last_day)");
                    table.CheckConstraint("ck_absences_kind", "kind in ('Vacation', 'Sick', 'PaidLeave', 'UnpaidLeave')");
                    table.CheckConstraint("ck_absences_status", "status in ('Pending', 'Approved', 'Rejected', 'Withdrawn', 'CancelRequested', 'Cancelled')");
                    table.ForeignKey(
                        name: "fk_absences_users_decided_by",
                        column: x => x.decided_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_absences_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "balance_entries",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    account = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    date = table.Column<LocalDate>(type: "date", nullable: false),
                    amount = table.Column<decimal>(type: "numeric(9,2)", precision: 9, scale: 2, nullable: false),
                    absence_id = table.Column<Guid>(type: "uuid", nullable: true),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_balance_entries", x => x.id);
                    table.CheckConstraint("ck_balance_entries_account", "account in ('Days', 'Minutes')");
                    table.CheckConstraint("ck_balance_entries_kind", "kind in ('Opening', 'Yearly', 'Vacation', 'Month', 'Correction')");
                    table.ForeignKey(
                        name: "fk_balance_entries_absences_absence_id",
                        column: x => x.absence_id,
                        principalTable: "absences",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_balance_entries_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_balance_entries_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_users_vacation_days",
                table: "users",
                sql: "vacation_days_per_year between 0 and 60");

            migrationBuilder.CreateIndex(
                name: "ix_absences_decided_by",
                table: "absences",
                column: "decided_by");

            migrationBuilder.CreateIndex(
                name: "ix_absences_status",
                table: "absences",
                column: "status",
                filter: "status in ('Pending', 'CancelRequested')");

            migrationBuilder.CreateIndex(
                name: "ix_absences_user_id_first_day",
                table: "absences",
                columns: new[] { "user_id", "first_day" });

            migrationBuilder.CreateIndex(
                name: "ix_balance_entries_absence_id",
                table: "balance_entries",
                column: "absence_id");

            migrationBuilder.CreateIndex(
                name: "ix_balance_entries_created_by",
                table: "balance_entries",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_balance_entries_user_id_account_date",
                table: "balance_entries",
                columns: new[] { "user_id", "account", "date" });

            migrationBuilder.CreateIndex(
                name: "ux_balance_entries_yearly",
                table: "balance_entries",
                columns: new[] { "user_id", "account", "date" },
                unique: true,
                filter: "kind = 'Yearly'");

            // A person cannot be away twice on the same day: waiting and approved absences never overlap.
            // Refused, withdrawn and cancelled ones stay in the table and do not count.
            migrationBuilder.Sql("""
                alter table absences add constraint ex_absences_no_overlap
                    exclude using gist (user_id with =, daterange(first_day, last_day, '[]') with &&)
                    where (status in ('Pending', 'Approved', 'CancelRequested'));
                """);

            // Balance lines can only be added. A mistake is undone with an opposite line, so the history stays whole.
            migrationBuilder.Sql("""
                create function balance_entries_append_only() returns trigger language plpgsql as $$
                begin
                    raise exception 'balance_entries only accepts new rows';
                end $$;
                create trigger balance_entries_no_change before update or delete on balance_entries
                    for each row execute function balance_entries_append_only();
                create trigger balance_entries_no_truncate before truncate on balance_entries
                    for each statement execute function balance_entries_append_only();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("drop trigger balance_entries_no_truncate on balance_entries; drop trigger balance_entries_no_change on balance_entries; drop function balance_entries_append_only();");

            migrationBuilder.DropTable(
                name: "balance_entries");

            migrationBuilder.DropTable(
                name: "absences");

            migrationBuilder.DropCheckConstraint(
                name: "ck_users_vacation_days",
                table: "users");

            migrationBuilder.DropColumn(
                name: "vacation_days_per_year",
                table: "users");
        }
    }
}
