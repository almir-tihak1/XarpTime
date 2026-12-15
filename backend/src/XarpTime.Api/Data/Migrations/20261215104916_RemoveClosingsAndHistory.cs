using System;
using System.Collections.Generic;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace XarpTime.Api.Data.Migrations
{
    /// <summary>
    /// Months are no longer closed and there is no history: the accounts count every finished month from the time as it
    /// stands. The locks on time and absences go, the month result lines go (the months are worked out live instead),
    /// and the closings and the history with them.
    /// </summary>
    public partial class RemoveClosingsAndHistory : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                drop trigger absences_closed_month on absences;
                drop function absences_closed_month();
                drop trigger time_entries_closed_month on time_entries;
                drop function time_entries_closed_month();
                drop function month_closed(uuid, date, date);
                drop trigger month_closings_no_truncate on month_closings;
                drop trigger month_closings_guard on month_closings;
                drop function month_closings_guard();
                drop trigger audit_log_no_truncate on audit_log;
                drop trigger audit_log_no_change on audit_log;
                drop function audit_log_append_only();
                """);

            // Balance lines are otherwise never deleted: the guard steps aside only for the month results.
            migrationBuilder.Sql("""
                alter table balance_entries disable trigger balance_entries_no_change;
                delete from balance_entries where kind = 'Month';
                alter table balance_entries enable trigger balance_entries_no_change;
                """);

            migrationBuilder.DropForeignKey(
                name: "fk_balance_entries_month_closings_month_closing_id",
                table: "balance_entries");

            migrationBuilder.DropTable(
                name: "audit_log");

            migrationBuilder.DropTable(
                name: "month_closings");

            migrationBuilder.DropIndex(
                name: "ix_balance_entries_month_closing_id",
                table: "balance_entries");

            migrationBuilder.DropCheckConstraint(
                name: "ck_balance_entries_kind",
                table: "balance_entries");

            migrationBuilder.DropColumn(
                name: "month_closing_id",
                table: "balance_entries");

            migrationBuilder.AddCheckConstraint(
                name: "ck_balance_entries_kind",
                table: "balance_entries",
                sql: "kind in ('Opening', 'Yearly', 'Vacation', 'Correction')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_balance_entries_kind",
                table: "balance_entries");

            migrationBuilder.AddColumn<Guid>(
                name: "month_closing_id",
                table: "balance_entries",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "audit_log",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityAlwaysColumn),
                    action = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    actor_id = table.Column<Guid>(type: "uuid", nullable: false),
                    at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    entity = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    entity_id = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    @new = table.Column<JsonDocument>(name: "new", type: "jsonb", nullable: true),
                    old = table.Column<JsonDocument>(type: "jsonb", nullable: true),
                    reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    subject_user_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_audit_log", x => x.id);
                    table.ForeignKey(
                        name: "fk_audit_log_users_actor_id",
                        column: x => x.actor_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_audit_log_users_subject_user_id",
                        column: x => x.subject_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "month_closings",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    closed_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    closed_by = table.Column<Guid>(type: "uuid", nullable: false),
                    counted_from = table.Column<LocalDate>(type: "date", nullable: false),
                    counted_to = table.Column<LocalDate>(type: "date", nullable: false),
                    month = table.Column<LocalDate>(type: "date", nullable: false),
                    norm_minutes = table.Column<int>(type: "integer", nullable: false),
                    paid_leave_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    recognized_minutes = table.Column<int>(type: "integer", nullable: false),
                    reopen_reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    reopened_at = table.Column<Instant>(type: "timestamp with time zone", nullable: true),
                    reopened_by = table.Column<Guid>(type: "uuid", nullable: true),
                    result_minutes = table.Column<int>(type: "integer", nullable: false),
                    sick_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    unpaid_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    unrecorded_dates = table.Column<List<LocalDate>>(type: "date[]", nullable: false),
                    unrecorded_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    vacation_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    xmin = table.Column<uint>(type: "xid", rowVersion: true, nullable: false),
                    workdays = table.Column<int>(type: "integer", nullable: false),
                    worked_minutes = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_month_closings", x => x.id);
                    table.CheckConstraint("ck_month_closings_counted", "counted_from >= month and counted_to >= counted_from and counted_to < month + interval '1 month'");
                    table.CheckConstraint("ck_month_closings_figures", "workdays >= 0 and norm_minutes >= 0 and worked_minutes >= 0 and recognized_minutes >= 0 and unrecorded_days >= 0");
                    table.CheckConstraint("ck_month_closings_month", "extract(day from month) = 1");
                    table.CheckConstraint("ck_month_closings_reopened", "(reopened_at is null and reopened_by is null and reopen_reason is null) or (reopened_at is not null and reopened_by is not null and length(btrim(reopen_reason)) > 0)");
                    table.CheckConstraint("ck_month_closings_result", "result_minutes = worked_minutes + recognized_minutes - norm_minutes");
                    table.ForeignKey(
                        name: "fk_month_closings_users_closed_by",
                        column: x => x.closed_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_month_closings_users_reopened_by",
                        column: x => x.reopened_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_month_closings_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_balance_entries_month_closing_id",
                table: "balance_entries",
                column: "month_closing_id");

            migrationBuilder.AddCheckConstraint(
                name: "ck_balance_entries_kind",
                table: "balance_entries",
                sql: "kind in ('Opening', 'Yearly', 'Vacation', 'Month', 'Correction')");

            migrationBuilder.CreateIndex(
                name: "ix_audit_log_actor_id",
                table: "audit_log",
                column: "actor_id");

            migrationBuilder.CreateIndex(
                name: "ix_audit_log_at",
                table: "audit_log",
                column: "at");

            migrationBuilder.CreateIndex(
                name: "ix_audit_log_entity_entity_id",
                table: "audit_log",
                columns: new[] { "entity", "entity_id" });

            migrationBuilder.CreateIndex(
                name: "ix_audit_log_subject_user_id",
                table: "audit_log",
                column: "subject_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_month_closings_closed_by",
                table: "month_closings",
                column: "closed_by");

            migrationBuilder.CreateIndex(
                name: "ix_month_closings_month",
                table: "month_closings",
                column: "month");

            migrationBuilder.CreateIndex(
                name: "ix_month_closings_reopened_by",
                table: "month_closings",
                column: "reopened_by");

            migrationBuilder.CreateIndex(
                name: "ux_month_closings_active",
                table: "month_closings",
                columns: new[] { "user_id", "month" },
                unique: true,
                filter: "reopened_at is null");

            migrationBuilder.AddForeignKey(
                name: "fk_balance_entries_month_closings_month_closing_id",
                table: "balance_entries",
                column: "month_closing_id",
                principalTable: "month_closings",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            // The tables and locks come back empty: the month results deleted on the way up are not restored.
            migrationBuilder.Sql("""
                create function audit_log_append_only() returns trigger language plpgsql as $$
                begin
                    raise exception 'audit_log only accepts new rows';
                end $$;
                create trigger audit_log_no_change before update or delete on audit_log
                    for each row execute function audit_log_append_only();
                create trigger audit_log_no_truncate before truncate on audit_log
                    for each statement execute function audit_log_append_only();
                """);

            migrationBuilder.Sql("""
                create function month_closings_guard() returns trigger language plpgsql as $$
                begin
                    if tg_op <> 'UPDATE' then
                        raise exception 'month_closings rows are never deleted';
                    end if;
                    if old.reopened_at is not null
                        or (to_jsonb(new) - array['reopened_at', 'reopened_by', 'reopen_reason'])
                            <> (to_jsonb(old) - array['reopened_at', 'reopened_by', 'reopen_reason']) then
                        raise exception 'a closed month only changes by being reopened, once';
                    end if;
                    return new;
                end $$;
                create trigger month_closings_guard before update or delete on month_closings
                    for each row execute function month_closings_guard();
                create trigger month_closings_no_truncate before truncate on month_closings
                    for each statement execute function month_closings_guard();
                """);

            // True when a month from the first to the last day is closed for the person. The last day may be 'infinity'.
            migrationBuilder.Sql("""
                create function month_closed(p_user uuid, p_first date, p_last date) returns boolean language sql as $$
                    select exists (
                        select 1 from month_closings c
                        where c.user_id = p_user and c.reopened_at is null
                          and c.month <= p_last
                          and c.month >= make_date(extract(year from p_first)::int, extract(month from p_first)::int, 1))
                $$;
                """);

            // Time in a closed month cannot be added, changed or removed. The share lock on the person waits for a
            // closing of the same person that is under way (it holds the row for update), so nothing slips in between.
            migrationBuilder.Sql("""
                create function time_entries_closed_month() returns trigger language plpgsql as $$
                begin
                    if tg_op in ('UPDATE', 'DELETE') then
                        perform 1 from users where id = old.user_id for share;
                        if month_closed(old.user_id, (old.started_at at time zone 'Europe/Sarajevo')::date,
                                coalesce(((old.ended_at - interval '1 microsecond') at time zone 'Europe/Sarajevo')::date, 'infinity')) then
                            raise exception 'month_closed';
                        end if;
                    end if;
                    if tg_op in ('INSERT', 'UPDATE') then
                        perform 1 from users where id = new.user_id for share;
                        if month_closed(new.user_id, (new.started_at at time zone 'Europe/Sarajevo')::date,
                                coalesce(((new.ended_at - interval '1 microsecond') at time zone 'Europe/Sarajevo')::date, 'infinity')) then
                            raise exception 'month_closed';
                        end if;
                    end if;
                    return coalesce(new, old);
                end $$;
                create trigger time_entries_closed_month before insert or update or delete on time_entries
                    for each row execute function time_entries_closed_month();
                """);

            // The same for absences: a new one, or a change of status, kind or days, in a closed month is refused.
            migrationBuilder.Sql("""
                create function absences_closed_month() returns trigger language plpgsql as $$
                begin
                    if tg_op = 'UPDATE' and new.status = old.status and new.kind = old.kind and new.first_day = old.first_day
                            and new.last_day = old.last_day and new.half_day = old.half_day then
                        return new;
                    end if;
                    if tg_op in ('UPDATE', 'DELETE') then
                        perform 1 from users where id = old.user_id for share;
                        if month_closed(old.user_id, old.first_day, old.last_day) then
                            raise exception 'month_closed';
                        end if;
                    end if;
                    if tg_op in ('INSERT', 'UPDATE') then
                        perform 1 from users where id = new.user_id for share;
                        if month_closed(new.user_id, new.first_day, new.last_day) then
                            raise exception 'month_closed';
                        end if;
                    end if;
                    return coalesce(new, old);
                end $$;
                create trigger absences_closed_month before insert or update or delete on absences
                    for each row execute function absences_closed_month();
                """);
        }
    }
}
