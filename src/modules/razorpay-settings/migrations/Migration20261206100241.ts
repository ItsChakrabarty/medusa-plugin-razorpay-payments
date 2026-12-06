import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261206100241 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "razorpay_config" ("id" text not null, "enabled" boolean not null default false, "key_id" text null, "key_secret" text null, "webhook_secret" text null, "merchant_name" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "razorpay_config_pkey" primary key ("id"));`
    )
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_razorpay_config_deleted_at" ON "razorpay_config" ("deleted_at") WHERE deleted_at IS NULL;`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "razorpay_config" cascade;`)
  }
}
