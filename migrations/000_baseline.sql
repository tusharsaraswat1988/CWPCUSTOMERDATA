-- CWP Schema-Only Baseline (generated from DB-DEV clone at schema 066)
-- Safe for fresh empty database provisioning only; skipped on existing >=066 DBs.

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA public;
CREATE SCHEMA IF NOT EXISTS meta;

CREATE SEQUENCE IF NOT EXISTS public."admin_push_subscriptions_id_seq" AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."admin_security_events_id_seq" AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."audit_logs_id_seq" AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."job_applications_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."staff_attendance_locations_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."staff_attendance_logs_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;

CREATE TABLE IF NOT EXISTS meta."schema_migrations" (
  "version" character varying(50) NOT NULL,
  "name" character varying(255) NOT NULL,
  "checksum" character varying(64) NOT NULL,
  "applied_by" character varying(100) NOT NULL,
  "applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public."addon_service_applicability" (
  "addon_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."addon_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "addon_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying NOT NULL,
  "all_cities" boolean DEFAULT false NOT NULL,
  "city_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "applicable_service_codes" text[] DEFAULT '{}'::text[] NOT NULL,
  "applicable_package_codes" text[] DEFAULT '{}'::text[] NOT NULL,
  "min_qty" integer DEFAULT 1 NOT NULL,
  "max_qty" integer DEFAULT 10 NOT NULL,
  "pricing_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "published_at" timestamp with time zone,
  "published_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."addons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "addon_code" character varying(64),
  "name" character varying(150) NOT NULL,
  "tagline" character varying(255),
  "details" text,
  "pricing_model" character varying(30) DEFAULT 'fixed'::character varying,
  "default_price" numeric(10,2) DEFAULT 0.00,
  "pricing_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "default_quantity" integer DEFAULT 1 NOT NULL,
  "frequency_id" uuid,
  "validity_days" integer,
  "is_optional" boolean DEFAULT true NOT NULL,
  "execution_mode" character varying(30) DEFAULT 'during_main_service'::character varying NOT NULL,
  "required_staff_capability" character varying(64),
  "checklist_requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "proof_requirements" jsonb DEFAULT '{"required": false, "after_min": 0, "before_min": 0}'::jsonb NOT NULL,
  "expected_duration_minutes" integer DEFAULT 15 NOT NULL,
  "city_zone_applicability" jsonb DEFAULT '{"zones": [], "cities": [], "all_cities": true}'::jsonb NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" character varying(100) DEFAULT 'system'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "price" numeric(10,2) DEFAULT 0 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."admin_notification_reads" (
  "notification_id" uuid NOT NULL,
  "recipient_key" character varying(160) NOT NULL,
  "actor_id" character varying(120),
  "username" character varying(120),
  "read_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."admin_notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "dedupe_key" character varying(160),
  "severity" character varying(20) DEFAULT 'info'::character varying NOT NULL,
  "category" character varying(60) DEFAULT 'system'::character varying NOT NULL,
  "title" character varying(200) NOT NULL,
  "message" text NOT NULL,
  "entity_type" character varying(60),
  "entity_id" character varying(120),
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "target_roles" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "is_read" boolean DEFAULT false NOT NULL,
  "read_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "read_by_actor" character varying(120),
  "read_at" timestamp with time zone,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" character varying(120),
  "expires_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."admin_push_config" (
  "config_key" character varying(64) NOT NULL,
  "config_value" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."admin_push_subscriptions" (
  "id" bigint DEFAULT nextval('admin_push_subscriptions_id_seq'::regclass) NOT NULL,
  "endpoint" text NOT NULL,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "admin_user" character varying(128) DEFAULT 'admin'::character varying,
  "device_label" character varying(255) DEFAULT ''::character varying,
  "user_agent" text DEFAULT ''::text,
  "is_active" boolean DEFAULT true,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public."admin_security_events" (
  "id" bigint DEFAULT nextval('admin_security_events_id_seq'::regclass) NOT NULL,
  "event_type" character varying(50) NOT NULL,
  "actor" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "ip_address" character varying(45),
  "browser" character varying(80),
  "os" character varying(80),
  "summary" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."admin_trusted_devices" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "admin_id" uuid,
  "token_hash" character varying(64) NOT NULL,
  "device_label" character varying(120) NOT NULL,
  "browser" character varying(80) NOT NULL,
  "os" character varying(80) NOT NULL,
  "first_registered_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "last_used_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "trust_expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "revoked_by" character varying(100),
  "ip_address" character varying(45)
);
CREATE TABLE IF NOT EXISTS public."admin_users" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "username" character varying(50) NOT NULL,
  "phone" character varying(10),
  "password_hash" character varying(255) NOT NULL,
  "role" character varying(20) DEFAULT 'superadmin'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "last_login_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."app_settings" (
  "key" character varying(100) NOT NULL,
  "value" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" character varying(100),
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."attendance_audit_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "attendance_id" integer,
  "staff_id" uuid NOT NULL,
  "attendance_date" date NOT NULL,
  "action" character varying(40) NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "actor" character varying(100) NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."attendance_correction_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "attendance_date" date NOT NULL,
  "requested_status" character varying(30),
  "requested_checkin_at" timestamp with time zone,
  "requested_checkout_at" timestamp with time zone,
  "reason" text NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "reviewed_by" character varying(100),
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."attendance_geofence_audit_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "geofence_id" uuid NOT NULL,
  "action" text NOT NULL,
  "version" integer NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb NOT NULL,
  "reason" text,
  "actor" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."attendance_geofences" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "site_label" text,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "zone_id" uuid,
  "latitude" numeric(10,7) NOT NULL,
  "longitude" numeric(10,7) NOT NULL,
  "radius_meters" integer NOT NULL,
  "max_accuracy_meters" integer DEFAULT 100 NOT NULL,
  "applies_to_checkin" boolean DEFAULT true NOT NULL,
  "applies_to_checkout" boolean DEFAULT true NOT NULL,
  "status" text DEFAULT 'active'::text NOT NULL,
  "effective_from" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "effective_until" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "reason" text NOT NULL,
  "created_by" text NOT NULL,
  "updated_by" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deactivated_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."audit_logs" (
  "id" bigint DEFAULT nextval('audit_logs_id_seq'::regclass) NOT NULL,
  "entity_type" character varying(50) NOT NULL,
  "entity_id" character varying(100) NOT NULL,
  "action" character varying(100) NOT NULL,
  "changed_by" character varying(100) NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "ip_address" character varying(45),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."auth_rate_limits" (
  "bucket_key" character varying(200) NOT NULL,
  "bucket_type" character varying(30) NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "first_fail_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "window_start" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "locked_until" timestamp with time zone,
  "recently_locked" boolean DEFAULT false NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "metadata" jsonb,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."auth_sessions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "token_hash" character varying(64) NOT NULL,
  "user_type" character varying(20) NOT NULL,
  "staff_id" uuid,
  "admin_id" uuid,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "revoked_by" character varying(100),
  "ip_address" character varying(45),
  "user_agent" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "device_id" character varying(100),
  "last_activity_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "device_label" character varying(120),
  "browser" character varying(80),
  "os" character varying(80),
  "trusted_device_id" uuid
);
CREATE TABLE IF NOT EXISTS public."booking_addons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "addon_id" uuid NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "unit_price" numeric(10,2) DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."booking_consumables" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "service_category" character varying(20) NOT NULL,
  "cadence_mode" character varying(25) NOT NULL,
  "frequency" character varying(20),
  "interval_days" integer,
  "total_qty" integer DEFAULT 1 NOT NULL,
  "reserved_qty" integer DEFAULT 0 NOT NULL,
  "consumed_qty" integer DEFAULT 0 NOT NULL,
  "valid_from" date DEFAULT CURRENT_DATE NOT NULL,
  "valid_until" date,
  "last_completed_at" timestamp with time zone,
  "next_due_date" date,
  "preferred_staff_id" uuid,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."bookings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "package_id" uuid,
  "service_id" uuid,
  "asset_type" character varying(10) NOT NULL,
  "vehicle_id" uuid,
  "solar_id" uuid,
  "location_id" uuid NOT NULL,
  "assigned_dcc_staff_id" uuid,
  "frequency" character varying(20),
  "start_date" date DEFAULT CURRENT_DATE NOT NULL,
  "end_date" date,
  "total_amount" numeric(10,2) DEFAULT 0 NOT NULL,
  "payment_status" character varying(20) DEFAULT 'unpaid'::character varying NOT NULL,
  "total_count" integer DEFAULT 1 NOT NULL,
  "remaining_count" integer DEFAULT 1 NOT NULL,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "business_unit_id" uuid,
  "paid_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "due_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "historical_classification" character varying(25) DEFAULT 'verified'::character varying NOT NULL,
  "historical_reconciliation_status" character varying(30),
  "booking_status" character varying(30),
  "work_status" character varying(30),
  "entitlement_status" character varying(30),
  "invoice_status" character varying(30) DEFAULT 'not_issued'::character varying,
  "purchase_snapshot_id" uuid,
  "idempotency_key" character varying(160),
  "contract_id" uuid
);
CREATE TABLE IF NOT EXISTS public."business_units" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(20) NOT NULL,
  "name" character varying(120) NOT NULL,
  "city" character varying(80) NOT NULL,
  "state_name" character varying(80) NOT NULL,
  "state_code" character(2) NOT NULL,
  "legal_entity_name" character varying(160) NOT NULL,
  "gstin" character varying(15),
  "receipt_prefix" character varying(16) DEFAULT 'RCPT'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."carry_forward_obligations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "original_date" date NOT NULL,
  "reason" text,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."cities" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(50) NOT NULL,
  "name" character varying(120) NOT NULL,
  "state" character varying(120),
  "timezone" character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "business_unit_id" uuid,
  "state_name" character varying(80) DEFAULT 'Uttar Pradesh'::character varying NOT NULL,
  "state_code" character(2) DEFAULT '09'::bpchar NOT NULL
);
CREATE TABLE IF NOT EXISTS public."contract_amendments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" uuid NOT NULL,
  "amendment_type" character varying(30) NOT NULL,
  "before_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "after_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "price_delta" numeric(12,2) DEFAULT 0 NOT NULL,
  "reason" text,
  "idempotency_key" character varying(160),
  "amended_by" character varying(100),
  "amended_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."contract_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" uuid NOT NULL,
  "event_type" character varying(50) NOT NULL,
  "from_status" character varying(30),
  "to_status" character varying(30),
  "actor" character varying(100),
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."contract_staff_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "previous_staff_id" uuid,
  "assignment_type" character varying(20) DEFAULT 'primary'::character varying NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "reason" text,
  "assigned_by" character varying(100),
  "assigned_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."contracts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "contract_number" character varying(64) NOT NULL,
  "contract_type" character varying(30) NOT NULL,
  "status" character varying(30) DEFAULT 'draft'::character varying NOT NULL,
  "customer_id" uuid NOT NULL,
  "asset_id" uuid,
  "asset_type" character varying(30) DEFAULT 'vehicle'::character varying NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "service_id" uuid,
  "package_id" uuid,
  "catalogue_version_id" uuid,
  "catalogue_version_number" integer,
  "commercial_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "first_booking_date" date,
  "billing_frequency" character varying(30) DEFAULT 'monthly'::character varying NOT NULL,
  "service_frequency" character varying(30) DEFAULT 'daily'::character varying NOT NULL,
  "validity_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "renewal_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "cancellation_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "purchase_snapshot_id" uuid,
  "parent_contract_id" uuid,
  "renewed_to_contract_id" uuid,
  "version_number" integer DEFAULT 1 NOT NULL,
  "assigned_staff_id" uuid,
  "idempotency_key" character varying(160),
  "created_by" character varying(100),
  "updated_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."customer_packages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_code" character varying(50) NOT NULL,
  "package_name" character varying(150) NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid,
  "location_id" uuid,
  "service_category_id" character varying(30) NOT NULL,
  "total_quantity" integer NOT NULL,
  "redeemed_quantity" integer DEFAULT 0 NOT NULL,
  "remaining_quantity" integer NOT NULL,
  "unit_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "total_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "validity_months" integer DEFAULT 1 NOT NULL,
  "purchase_date" date DEFAULT CURRENT_DATE NOT NULL,
  "activation_date" date,
  "expiry_date" date NOT NULL,
  "status" character varying(30) DEFAULT 'active'::character varying NOT NULL,
  "payment_status" character varying(30) DEFAULT 'paid'::character varying NOT NULL,
  "notes" text,
  "created_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."customers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_code" character varying(32) NOT NULL,
  "name" character varying(150) NOT NULL,
  "phone" character varying(10),
  "alt_phone" character varying(15),
  "email" character varying(150),
  "notes" text,
  "source_sheet_name" character varying(50) DEFAULT 'App'::character varying,
  "source_row_index" integer DEFAULT 0,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "deleted_by" character varying(100),
  "deletion_reason" text,
  "name_hi" character varying(150),
  "address_hi" text,
  "secondary_address_hi" text,
  "is_lead" boolean DEFAULT false NOT NULL,
  "lead_status" character varying(30) DEFAULT 'open'::character varying NOT NULL,
  "lead_notes" text,
  "interested_service" character varying(50) DEFAULT 'Daily Car Cleaning'::character varying,
  "car_make" character varying(100),
  "car_color" character varying(50),
  "preferred_seater_type" character varying(20),
  "panel_count" integer,
  "lead_stage" character varying(40),
  "lead_source" character varying(60),
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "merged_into_customer_id" uuid,
  "merged_at" timestamp with time zone,
  "merged_by" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."dcc_daily_jobs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_date" date NOT NULL,
  "booking_id" uuid,
  "route_id" uuid,
  "route_stop_id" uuid,
  "vehicle_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "location_id" uuid NOT NULL,
  "assigned_staff_id" uuid NOT NULL,
  "actual_staff_id" uuid,
  "frequency" character varying(20) DEFAULT 'daily'::character varying NOT NULL,
  "status" character varying(30) DEFAULT 'auto_generated'::character varying NOT NULL,
  "photo_url" text,
  "gps_lat" numeric(10,7),
  "gps_lng" numeric(10,7),
  "gps_accuracy" numeric(8,2),
  "gps_distance_meters" numeric(10,2),
  "gps_verified" boolean,
  "client_mutation_id" uuid,
  "notes" text,
  "admin_notes" text,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."designations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(40) NOT NULL,
  "name" character varying(120) NOT NULL,
  "role_key" character varying(40) DEFAULT 'cleaner'::character varying NOT NULL,
  "description" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."document_sequences" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "financial_year" character varying(9) NOT NULL,
  "doc_type" character varying(20) NOT NULL,
  "last_seq" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."domain_outbox_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "aggregate_type" character varying(60) NOT NULL,
  "aggregate_id" uuid NOT NULL,
  "event_type" character varying(100) NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "correlation_id" character varying(64),
  "idempotency_key" character varying(160),
  "payload" jsonb NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "next_retry_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "dispatched_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."entitlement_accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "purchase_snapshot_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid,
  "location_id" uuid,
  "service_id" uuid,
  "addon_id" uuid,
  "entitlement_kind" character varying(30) DEFAULT 'wash'::character varying NOT NULL,
  "purchased_qty" integer DEFAULT 0 NOT NULL,
  "reserved_qty" integer DEFAULT 0 NOT NULL,
  "consumed_qty" integer DEFAULT 0 NOT NULL,
  "expired_qty" integer DEFAULT 0 NOT NULL,
  "adjusted_qty" integer DEFAULT 0 NOT NULL,
  "refunded_qty" integer DEFAULT 0 NOT NULL,
  "remaining_qty" integer DEFAULT 0 NOT NULL,
  "valid_from" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "valid_to" timestamp with time zone,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "asset_id" uuid
);
CREATE TABLE IF NOT EXISTS public."entitlement_ledger" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entitlement_account_id" uuid NOT NULL,
  "entry_type" character varying(20),
  "quantity" integer NOT NULL,
  "balance_after" integer NOT NULL,
  "reference_type" character varying(50),
  "reference_id" character varying(100),
  "sale_reference" character varying(100),
  "execution_reference" character varying(100),
  "idempotency_key" character varying(150),
  "reason" text,
  "actor" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "event_type" character varying(30),
  "work_occurrence_id" uuid
);
CREATE TABLE IF NOT EXISTS public."entitlement_visit_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "consumable_id" uuid NOT NULL,
  "service_job_id" uuid,
  "slot_reservation_id" uuid,
  "event_type" character varying(40) NOT NULL,
  "actor" character varying(100),
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."entity_marketing_tags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entity_type" character varying(20) NOT NULL,
  "entity_id" uuid NOT NULL,
  "tag_id" uuid NOT NULL,
  "sort_order" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."financial_ledger_entries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transaction_ref" character varying(64) NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "customer_id" uuid NOT NULL,
  "source_document_type" character varying(30) NOT NULL,
  "source_document_id" uuid NOT NULL,
  "parent_entry_id" uuid,
  "entry_type" character varying(40) NOT NULL,
  "direction" character varying(10) NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "currency" character(3) DEFAULT 'INR'::bpchar NOT NULL,
  "effective_date" date NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "actor" character varying(100) NOT NULL,
  "audit_ref" character varying(120),
  "idempotency_key" character varying(160),
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public."gst_tax_policies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "service_code" character varying(50),
  "tax_enabled" boolean DEFAULT false NOT NULL,
  "rate_pct" numeric(5,2),
  "sac_code" character varying(20),
  "hsn_code" character varying(20),
  "tax_mode" character varying(15) DEFAULT 'exclusive'::character varying NOT NULL,
  "rounding_mode" character varying(20) DEFAULT 'paise'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "updated_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."holiday_blackouts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "city" character varying(100),
  "zone" character varying(100),
  "service_id" uuid,
  "blackout_date" date NOT NULL,
  "reason" character varying(255) NOT NULL,
  "policy_override" character varying(30),
  "created_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."homepage_settings" (
  "id" character varying(50) DEFAULT 'primary_config'::character varying NOT NULL,
  "rates_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "offers_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "coupons_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "contact_phone" character varying(20) DEFAULT '7054007733'::character varying NOT NULL,
  "contact_email" character varying(100) DEFAULT 'cwpdetailers@gmail.com'::character varying NOT NULL,
  "office_address" text DEFAULT 'FIRST FLOOR, 32/14-4A, Annapurna Nagar Colony, Vidya Vihar Colony, Shivpurwa, Varanasi, Uttar Pradesh 221002'::text NOT NULL,
  "google_maps_url" text DEFAULT 'https://share.google/1sg9sRwZpnyFeYQty'::text NOT NULL,
  "gst_percent" numeric(5,2) DEFAULT 18.00 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."hybrid_membership_components" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "membership_id" uuid NOT NULL,
  "component_key" character varying(80) NOT NULL,
  "engine" character varying(8) NOT NULL,
  "component_config" jsonb NOT NULL,
  "status" character varying(24) DEFAULT 'pending'::character varying NOT NULL,
  "engine_record_id" uuid,
  "error" text,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_attempt_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "failure_stage" character varying(40),
  "error_category" character varying(40),
  "safe_error_message" text,
  "first_failed_at" timestamp with time zone,
  "last_failed_at" timestamp with time zone,
  "last_retry_at" timestamp with time zone,
  "next_retry_at" timestamp with time zone,
  "lease_expires_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."hybrid_membership_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "membership_id" uuid NOT NULL,
  "component_id" uuid,
  "event_type" character varying(40) NOT NULL,
  "from_status" character varying(40),
  "to_status" character varying(40),
  "error_category" character varying(40),
  "safe_message" text,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "actor" character varying(120) DEFAULT 'system'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."hybrid_membership_renewal_components" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "renewal_id" uuid NOT NULL,
  "component_key" character varying(80) NOT NULL,
  "engine" character varying(8) NOT NULL,
  "status" character varying(32) DEFAULT 'pending'::character varying NOT NULL,
  "engine_record_id" uuid,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_attempt_at" timestamp with time zone,
  "error_category" character varying(40),
  "safe_error_message" text,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."hybrid_membership_renewals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "membership_id" uuid NOT NULL,
  "idempotency_key" character varying(120) NOT NULL,
  "payment_reference" character varying(120),
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "currency" character varying(3) NOT NULL,
  "package_snapshot" jsonb NOT NULL,
  "status" character varying(32) NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "error_category" character varying(40),
  "safe_error_message" text,
  "initiated_by" character varying(120) DEFAULT 'admin'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "completed_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."hybrid_memberships" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "idempotency_key" character varying(120) NOT NULL,
  "package_id" uuid NOT NULL,
  "package_version" integer NOT NULL,
  "package_snapshot" jsonb NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid NOT NULL,
  "location_id" uuid,
  "city" character varying(120),
  "zone" character varying(120),
  "vehicle_segment" character varying(80),
  "price" numeric(12,2) NOT NULL,
  "currency" character varying(3) DEFAULT 'INR'::character varying NOT NULL,
  "status" character varying(32) NOT NULL,
  "starts_at" date NOT NULL,
  "renews_at" date NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "payment_reference" character varying(120),
  "cancellation_requested_at" timestamp with time zone,
  "cancellation_reason" text,
  "expired_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."hybrid_packages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_code" character varying(80) NOT NULL,
  "name" character varying(160) NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying NOT NULL,
  "city_zone_eligibility" jsonb DEFAULT '{"zones": [], "cities": [], "all_cities": true}'::jsonb NOT NULL,
  "vehicle_segments" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "price" numeric(12,2) NOT NULL,
  "currency" character varying(3) DEFAULT 'INR'::character varying NOT NULL,
  "validity_value" integer DEFAULT 1 NOT NULL,
  "validity_unit" character varying(12) DEFAULT 'months'::character varying NOT NULL,
  "billing_cycle" character varying(12) DEFAULT 'monthly'::character varying NOT NULL,
  "dcc_config" jsonb NOT NULL,
  "see_config" jsonb NOT NULL,
  "credit_policy" jsonb DEFAULT '{"expiry": "cycle_end", "rollover": false}'::jsonb NOT NULL,
  "activation_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "cancellation_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective_from" date,
  "effective_to" date,
  "created_by" character varying(120) DEFAULT 'admin'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "renewal_policy" jsonb DEFAULT '{"enabled": true, "price_mode": "original_purchase_price", "grace_period_days": 0, "renewal_window_days": 30}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public."idempotency_keys" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "scope" character varying(80) NOT NULL,
  "idempotency_key" character varying(160) NOT NULL,
  "request_hash" character(64) NOT NULL,
  "status" character varying(20) NOT NULL,
  "response_status" integer,
  "response_body" jsonb,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."invoice_lines" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "invoice_id" uuid NOT NULL,
  "description" text NOT NULL,
  "sac_hsn_code" character varying(20),
  "quantity" numeric(10,2) DEFAULT 1 NOT NULL,
  "unit_price" numeric(12,2) NOT NULL,
  "discount_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "taxable_value" numeric(12,2) DEFAULT 0 NOT NULL,
  "tax_rate_pct" numeric(5,2) DEFAULT 0 NOT NULL,
  "cgst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "sgst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "igst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "line_total" numeric(12,2) NOT NULL
);
CREATE TABLE IF NOT EXISTS public."invoices" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "invoice_number" character varying(64) NOT NULL,
  "financial_year" character varying(9) NOT NULL,
  "doc_type" character varying(20) NOT NULL,
  "billing_trigger" character varying(30) DEFAULT 'post_completion'::character varying NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "customer_id" uuid NOT NULL,
  "booking_id" uuid,
  "contract_id" uuid,
  "parent_invoice_id" uuid,
  "seller_gstin" character varying(15),
  "seller_state_code" character(2),
  "buyer_gstin" character varying(15),
  "place_of_supply_state_code" character(2),
  "subtotal" numeric(12,2) DEFAULT 0 NOT NULL,
  "discount_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "taxable_value" numeric(12,2) DEFAULT 0 NOT NULL,
  "cgst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "sgst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "igst_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "round_off_amount" numeric(10,2) DEFAULT 0 NOT NULL,
  "total_amount" numeric(12,2) NOT NULL,
  "allocated_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "credited_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "written_off_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "outstanding_balance" numeric(12,2) DEFAULT 0 NOT NULL,
  "issue_date" date NOT NULL,
  "due_date" date NOT NULL,
  "immutable_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "idempotency_key" character varying(160),
  "issued_by" character varying(100),
  "issued_at" timestamp with time zone,
  "cancelled_by" character varying(100),
  "cancelled_at" timestamp with time zone,
  "cancellation_reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."job_applications" (
  "id" integer DEFAULT nextval('job_applications_id_seq'::regclass) NOT NULL,
  "name" character varying(150) NOT NULL,
  "mobile" character varying(20) NOT NULL,
  "age" integer,
  "gender" character varying(20),
  "city" character varying(100),
  "email" character varying(150),
  "resume_url" text,
  "resume_filename" character varying(255),
  "remark" text,
  "status" character varying(30) DEFAULT 'new'::character varying NOT NULL,
  "admin_notes" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."job_execution_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_name" character varying(80) NOT NULL,
  "correlation_id" character varying(64),
  "status" character varying(20) NOT NULL,
  "started_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "finished_at" timestamp with time zone,
  "duration_ms" integer,
  "records_processed" integer DEFAULT 0 NOT NULL,
  "error_summary" text,
  "metadata" jsonb
);
CREATE TABLE IF NOT EXISTS public."leads" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "lead_code" character varying(32) NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "name" character varying(150) NOT NULL,
  "phone" character varying(15),
  "email" character varying(150),
  "lead_stage" character varying(40) DEFAULT 'new'::character varying NOT NULL,
  "lead_source" character varying(60),
  "interested_service" character varying(100),
  "notes" text,
  "lead_notes" jsonb,
  "converted_customer_id" uuid,
  "converted_at" timestamp with time zone,
  "converted_by" character varying(100),
  "conversion_idempotency_key" character varying(160),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."leave_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "leave_type_code" character varying(40) NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "days_count" numeric(5,2) NOT NULL,
  "reason" text NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "reviewed_by" character varying(100),
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."leave_types" (
  "code" character varying(40) NOT NULL,
  "name" character varying(80) NOT NULL,
  "is_paid" boolean DEFAULT true NOT NULL,
  "annual_quota" numeric(5,2),
  "is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."legacy_service_mapping" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "legacy_type" character varying(40) NOT NULL,
  "legacy_key" character varying(120) NOT NULL,
  "canonical_service_id" uuid,
  "canonical_package_id" uuid,
  "notes" text,
  "migrated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."marketing_tags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(64) NOT NULL,
  "label" character varying(80) NOT NULL,
  "display_color" character varying(40) DEFAULT '#1976D2'::character varying NOT NULL,
  "icon_identifier" character varying(80),
  "display_priority" integer DEFAULT 100 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "valid_from" timestamp with time zone,
  "valid_to" timestamp with time zone,
  "entity_applicability" jsonb DEFAULT '["service", "package", "addon"]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."media_assets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entity_type" character varying(30) NOT NULL,
  "entity_id" uuid NOT NULL,
  "media_slot" character varying(30) NOT NULL,
  "storage_url" text NOT NULL,
  "storage_key" text,
  "alt_text" character varying(255),
  "width" integer,
  "height" integer,
  "mime_type" character varying(100),
  "visibility" character varying(20) DEFAULT 'public'::character varying NOT NULL,
  "sort_order" integer DEFAULT 1 NOT NULL,
  "uploaded_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."operating_calendar_audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entity_type" character varying(40) NOT NULL,
  "entity_id" uuid,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "action" character varying(40) NOT NULL,
  "previous_value" jsonb,
  "new_value" jsonb,
  "effective_date" date,
  "changed_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."operating_hours" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "open_time" time without time zone DEFAULT '06:00:00'::time without time zone NOT NULL,
  "close_time" time without time zone DEFAULT '20:00:00'::time without time zone NOT NULL,
  "slot_step_minutes" integer DEFAULT 15 NOT NULL,
  "hourly_capacity" integer DEFAULT 8 NOT NULL,
  "weekly_off_days" integer[] DEFAULT '{}'::integer[] NOT NULL,
  "working_days" integer[] DEFAULT '{0,1,2,3,4,5,6}'::integer[] NOT NULL,
  "timezone" character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "service_id" uuid,
  "service_category" character varying(40),
  "weekly_windows_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective_from" date,
  "effective_to" date,
  "updated_by" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."operational_closures" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "closure_policy" character varying(20),
  "is_special_working_day" boolean DEFAULT false NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "closure_name" character varying(120),
  "closure_type" character varying(20) DEFAULT 'full_day'::character varying NOT NULL,
  "partial_windows_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "special_windows_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "created_by" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."package_addons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "addon_id" uuid NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "frequency_id" uuid,
  "is_included" boolean DEFAULT true NOT NULL,
  "override_price" numeric(10,2),
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."package_benefits" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "benefit_type" character varying(30) DEFAULT 'primary'::character varying NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "frequency_id" uuid,
  "validity_override_days" integer,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."package_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "frequency" character varying(20),
  "duration_months" integer
);
CREATE TABLE IF NOT EXISTS public."package_pricing_rules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "city" character varying(100),
  "zone" character varying(100),
  "vehicle_segment" character varying(40),
  "pricing_model" character varying(30) DEFAULT 'fixed'::character varying NOT NULL,
  "unit_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "min_charge" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "pricing_bands" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "effective_from" date,
  "effective_to" date,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."package_redemption_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid,
  "location_id" uuid,
  "quantity_redeemed" integer DEFAULT 1 NOT NULL,
  "balance_before" integer NOT NULL,
  "balance_after" integer NOT NULL,
  "redemption_date" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "redeemed_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "service_job_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."package_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying NOT NULL,
  "all_cities" boolean DEFAULT false NOT NULL,
  "city_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "zone_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "effective_from" timestamp with time zone,
  "effective_to" timestamp with time zone,
  "validity_days" integer DEFAULT 30 NOT NULL,
  "pricing_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "included_services_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "published_at" timestamp with time zone,
  "published_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."packages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_code" character varying(64),
  "name" character varying(150) NOT NULL,
  "tagline" character varying(255),
  "details" text,
  "main_service_id" uuid,
  "validity_value" integer,
  "validity_unit" character varying(20),
  "vehicle_segment" character varying(40),
  "city_zone_eligibility" jsonb DEFAULT '{"zones": [], "cities": [], "all_cities": true}'::jsonb NOT NULL,
  "pricing_model" character varying(30) DEFAULT 'fixed'::character varying,
  "base_price" numeric(10,2),
  "pricing_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective_from" date,
  "effective_to" date,
  "status" character varying(20) DEFAULT 'draft'::character varying,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" character varying(100) DEFAULT 'system'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "description" text,
  "validity_days" integer,
  "price_5_seater" numeric(10,2),
  "price_5_plus_seater" numeric(10,2),
  "is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payment_allocations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "booking_id" uuid NOT NULL,
  "invoice_id" uuid,
  "allocated_amount" numeric(12,2) NOT NULL,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "allocated_by" character varying(100) NOT NULL,
  "allocated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "reversed_by" character varying(100),
  "reversed_at" timestamp with time zone,
  "reversal_reason" text,
  "idempotency_key" uuid,
  "contract_id" uuid
);
CREATE TABLE IF NOT EXISTS public."payment_correction_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "event_type" character varying(35) NOT NULL,
  "effective_receiving_account_id" uuid,
  "effective_payment_date" date,
  "reason" text NOT NULL,
  "actor" character varying(100) NOT NULL,
  "idempotency_key" uuid,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payment_verification_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "event_type" character varying(30) NOT NULL,
  "previous_status" character varying(25),
  "new_status" character varying(25) NOT NULL,
  "reason" text,
  "actor" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "receipt_number" character varying(40) NOT NULL,
  "customer_id" uuid NOT NULL,
  "booking_id" uuid,
  "currency_code" character(3) DEFAULT 'INR'::bpchar NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "payment_mode" character varying(20) NOT NULL,
  "receiving_account_id" uuid NOT NULL,
  "payment_date" date NOT NULL,
  "reference_no" character varying(100),
  "verification_status" character varying(25) DEFAULT 'confirmed'::character varying NOT NULL,
  "collected_by_staff_id" uuid,
  "recorded_by" character varying(100) NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "notes" text,
  "idempotency_key" uuid
);
CREATE TABLE IF NOT EXISTS public."payroll_audit_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payroll_run_id" uuid NOT NULL,
  "staff_id" uuid,
  "action" character varying(50) NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "actor" character varying(100) NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payroll_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payroll_run_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "work_occurrence_id" uuid,
  "compensation_config_id" uuid,
  "compensation_version" integer,
  "earning_component_code" character varying(60) NOT NULL,
  "earning_component_type" character varying(40) NOT NULL,
  "description" text NOT NULL,
  "quantity" numeric(10,2) DEFAULT 1 NOT NULL,
  "rate" numeric(12,2) DEFAULT 0 NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "is_deduction" boolean DEFAULT false NOT NULL,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."payroll_runs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "period_code" character varying(40) NOT NULL,
  "period_type" character varying(20) DEFAULT 'monthly'::character varying NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "status" character varying(30) DEFAULT 'draft'::character varying NOT NULL,
  "total_gross" numeric(14,2) DEFAULT 0 NOT NULL,
  "total_deductions" numeric(14,2) DEFAULT 0 NOT NULL,
  "total_net_payable" numeric(14,2) DEFAULT 0 NOT NULL,
  "total_settled" numeric(14,2) DEFAULT 0 NOT NULL,
  "source_hash" character varying(64),
  "calculated_at" timestamp with time zone,
  "approved_by" character varying(100),
  "approved_at" timestamp with time zone,
  "finalized_by" character varying(100),
  "finalized_at" timestamp with time zone,
  "reversed_by" character varying(100),
  "reversed_at" timestamp with time zone,
  "reversal_reason" text,
  "created_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."purchase_snapshots" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "sale_reference" character varying(100) NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid,
  "location_id" uuid,
  "package_id" uuid,
  "package_version" integer DEFAULT 1 NOT NULL,
  "package_code" character varying(64),
  "package_name" character varying(150),
  "service_definitions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "addon_definitions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "quantities" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "frequencies" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "validity" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "vehicle_segment" character varying(40),
  "city" character varying(100),
  "zone" character varying(100),
  "base_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "discount_amount" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "final_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "currency" character varying(10) DEFAULT 'INR'::character varying NOT NULL,
  "terms" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" character varying(30) DEFAULT 'active'::character varying NOT NULL,
  "purchased_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "created_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "package_version_id" uuid,
  "pricing_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public."receiving_accounts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "name" character varying(120) NOT NULL,
  "account_type" character varying(20) NOT NULL,
  "account_identifier" character varying(120) NOT NULL,
  "ifsc_code" character varying(20),
  "upi_id" character varying(120),
  "is_default" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."refund_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "refund_number" character varying(64) NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "payment_id" uuid NOT NULL,
  "credit_note_id" uuid,
  "amount" numeric(12,2) NOT NULL,
  "status" character varying(20) DEFAULT 'requested'::character varying NOT NULL,
  "reason" text NOT NULL,
  "payout_account_details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "payout_reference" character varying(120),
  "failure_reason" text,
  "requested_by" character varying(100) NOT NULL,
  "approved_by" character varying(100),
  "approved_at" timestamp with time zone,
  "processed_by" character varying(100),
  "completed_at" timestamp with time zone,
  "idempotency_key" character varying(160),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."route_stops" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "route_id" uuid NOT NULL,
  "subscription_id" uuid,
  "subscription_vehicle_id" uuid,
  "vehicle_id" uuid,
  "customer_id" uuid,
  "location_id" uuid,
  "sequence_order" integer NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "booking_id" uuid,
  "is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."route_temp_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "route_id" uuid NOT NULL,
  "original_staff_id" uuid,
  "cover_staff_id" uuid NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "reason" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."routes" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "route_code" character varying(50),
  "route_name" character varying(150),
  "description" text,
  "operational_area" character varying(150),
  "status" character varying(20) DEFAULT 'active'::character varying,
  "assigned_staff_id" uuid,
  "created_by" character varying(100) DEFAULT 'admin'::character varying,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "name" character varying(120),
  "area" character varying(120),
  "staff_id" uuid,
  "is_active" boolean DEFAULT true NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid
);
CREATE TABLE IF NOT EXISTS public."salary_settlements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "payroll_run_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "payout_account_id" uuid,
  "payment_method" character varying(30) NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "payment_date" date NOT NULL,
  "reference_utr" character varying(120),
  "recorded_by" character varying(100) NOT NULL,
  "verification_status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "verified_by" character varying(100),
  "verified_at" timestamp with time zone,
  "evidence_ref" text,
  "notes" text,
  "ledger_entry_id" uuid,
  "idempotency_key" character varying(160),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."service_categories" (
  "id" character varying(30) NOT NULL,
  "display_name" character varying(50) NOT NULL,
  "description" text,
  "is_active" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."service_executions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL,
  "staff_id" uuid,
  "started_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "ended_at" timestamp with time zone,
  "actual_quantity" integer,
  "measurements" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "checklist_results" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "proof_photos" jsonb DEFAULT '{"after": [], "before": []}'::jsonb NOT NULL,
  "customer_confirmation" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "outcome" character varying(30) DEFAULT 'completed'::character varying NOT NULL,
  "exception_reason" text,
  "approval_reference" character varying(120),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "client_mutation_id" uuid
);
CREATE TABLE IF NOT EXISTS public."service_frequencies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(64) NOT NULL,
  "name" character varying(150) NOT NULL,
  "frequency_type" character varying(30) NOT NULL,
  "interval_value" integer DEFAULT 1 NOT NULL,
  "interval_unit" character varying(20) DEFAULT 'day'::character varying NOT NULL,
  "recurrence_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "start_date" date,
  "end_date" date,
  "timezone" character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
  "missed_visit_policy" character varying(30) DEFAULT 'skip'::character varying NOT NULL,
  "carry_forward_policy" character varying(30) DEFAULT 'none'::character varying NOT NULL,
  "blackout_config" jsonb DEFAULT '{"skip_holidays": false, "weekly_off_days": []}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."service_job_addons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL,
  "addon_id" uuid NOT NULL,
  "addon_name_snapshot" character varying(150) NOT NULL,
  "execution_mode" character varying(30) DEFAULT 'during_main_service'::character varying NOT NULL,
  "entitlement_account_id" uuid,
  "is_required" boolean DEFAULT true NOT NULL,
  "status" character varying(30) DEFAULT 'pending'::character varying NOT NULL,
  "checklist_results" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "proof_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "completed_by" character varying(100),
  "completed_at" timestamp with time zone,
  "exception_reason" text,
  "approved_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."service_jobs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid,
  "location_id" uuid NOT NULL,
  "service_category_id" character varying(30),
  "service_type" character varying(100),
  "package_details" text,
  "site_details" jsonb,
  "scheduled_date" date,
  "status" character varying(30) DEFAULT 'assigned'::character varying NOT NULL,
  "special_instructions" text,
  "photo_url" text,
  "photo_storage_key" character varying(255),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "before_photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "after_photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "completion_notes" text,
  "seater_type" character varying(20),
  "panel_count" integer,
  "package_code" character varying(100),
  "cancellation_reason" character varying(255),
  "cancellation_remarks" text,
  "cancelled_at" timestamp with time zone,
  "cancelled_by" character varying(100),
  "scheduled_time" character varying(50),
  "sequence_order" integer,
  "package_id" uuid,
  "entitlement_consumed" boolean DEFAULT false NOT NULL,
  "service_price" numeric(10,2) DEFAULT 0.00 NOT NULL,
  "payment_status" character varying(30) DEFAULT 'pending'::character varying NOT NULL,
  "failure_reason" character varying(255),
  "failure_remarks" text,
  "failed_at" timestamp with time zone,
  "failed_by" character varying(100),
  "booking_source" character varying(50) DEFAULT 'admin'::character varying NOT NULL,
  "service_id" uuid,
  "service_name_snapshot" character varying(150),
  "timezone" character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
  "city" character varying(100),
  "zone" character varying(100),
  "entitlement_account_id" uuid,
  "purchase_snapshot_id" uuid,
  "service_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "checklist_requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "proof_requirements" jsonb DEFAULT '{"required": false, "after_min": 0, "before_min": 0}'::jsonb NOT NULL,
  "booking_id" uuid,
  "service_category" character varying(20),
  "asset_type" character varying(10) DEFAULT 'vehicle'::character varying NOT NULL,
  "solar_id" uuid,
  "assigned_staff_id" uuid,
  "enrolled_at" timestamp with time zone,
  "checklist_results" jsonb,
  "verified_at" timestamp with time zone,
  "verified_by" character varying(100),
  "auto_verify_at" timestamp with time zone,
  "notes" text,
  "is_billable" boolean DEFAULT true NOT NULL,
  "start_gps_lat" numeric(10,7),
  "start_gps_lng" numeric(10,7),
  "start_gps_accuracy" numeric(8,2),
  "start_gps_distance_meters" numeric(10,2),
  "start_gps_verified" boolean,
  "complete_gps_lat" numeric(10,7),
  "complete_gps_lng" numeric(10,7),
  "complete_gps_accuracy" numeric(8,2),
  "complete_gps_distance_meters" numeric(10,2),
  "complete_gps_verified" boolean,
  "punch_location_status" character varying(30),
  "consumable_id" uuid,
  "slot_reservation_id" uuid,
  "duration_minutes" integer,
  "idempotency_key" character varying(160)
);
CREATE TABLE IF NOT EXISTS public."service_locations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "address_type" character varying(20) DEFAULT 'primary'::character varying NOT NULL,
  "address_text" text NOT NULL,
  "google_maps_url" text,
  "latitude" numeric(10,7),
  "longitude" numeric(10,7),
  "parking_details" character varying(255),
  "photo_url" text,
  "photo_storage_key" character varying(255),
  "is_primary" boolean DEFAULT true NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "address_text_hi" text,
  "location_name" character varying(120),
  "label" character varying(60) DEFAULT 'Home'::character varying NOT NULL,
  "city_id" uuid,
  "zone_id" uuid
);
CREATE TABLE IF NOT EXISTS public."service_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "client_mutation_id" uuid NOT NULL,
  "staff_id" uuid,
  "subscription_id" uuid,
  "vehicle_id" uuid,
  "job_id" uuid,
  "service_date" date NOT NULL,
  "status" character varying(30) DEFAULT 'completed'::character varying NOT NULL,
  "completed_at_device" timestamp with time zone NOT NULL,
  "synced_at_server" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "conflict_resolved" boolean DEFAULT false NOT NULL,
  "notes" text,
  "photo_url" text,
  "source" character varying(20) DEFAULT 'staff_portal'::character varying NOT NULL,
  "device_metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "car_not_present" boolean DEFAULT false NOT NULL,
  "tag" character varying(50) DEFAULT NULL::character varying,
  "punch_latitude" numeric(10,7),
  "punch_longitude" numeric(10,7),
  "punch_accuracy_meters" numeric(8,2),
  "punch_distance_meters" numeric(10,2),
  "punch_verified" boolean,
  "punch_verification_status" character varying(30) DEFAULT 'pending'::character varying,
  "punch_metadata" jsonb,
  "admin_notes" text,
  "admin_updated_at" timestamp with time zone,
  "admin_updated_by" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."service_versions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "service_id" uuid NOT NULL,
  "version" integer,
  "snapshot" jsonb,
  "changed_by" character varying(100) DEFAULT 'system'::character varying NOT NULL,
  "change_reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "version_number" integer,
  "status" character varying(20) DEFAULT 'draft'::character varying NOT NULL,
  "all_cities" boolean DEFAULT false NOT NULL,
  "city_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "zone_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "effective_from" timestamp with time zone,
  "effective_to" timestamp with time zone,
  "pricing_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "config_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "published_at" timestamp with time zone,
  "published_by" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."services" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "service_code" character varying(64),
  "name" character varying(150) NOT NULL,
  "name_hi" character varying(150),
  "service_category_id" character varying(40),
  "service_model" character varying(30) DEFAULT 'one_time'::character varying,
  "description" text,
  "tagline" character varying(255),
  "details" text,
  "execution_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "expected_duration_minutes" integer DEFAULT 30 NOT NULL,
  "checklist_requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "photo_requirements" jsonb DEFAULT '{"required": false, "after_min": 0, "before_min": 0}'::jsonb NOT NULL,
  "required_staff_capability" character varying(64),
  "city_zone_applicability" jsonb DEFAULT '{"zones": [], "cities": [], "all_cities": true}'::jsonb NOT NULL,
  "status" character varying(20) DEFAULT 'draft'::character varying,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" character varying(100) DEFAULT 'system'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "category" character varying(20),
  "price_5_seater" numeric(10,2),
  "price_5_plus_seater" numeric(10,2),
  "is_active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "asset_type" character varying(20) DEFAULT 'vehicle'::character varying NOT NULL,
  "config_json" jsonb,
  "duration_minutes" integer,
  "buffer_before_minutes" integer DEFAULT 0 NOT NULL,
  "buffer_after_minutes" integer DEFAULT 0 NOT NULL,
  "required_team_size" integer,
  "required_skills" text[] DEFAULT '{}'::text[] NOT NULL
);
CREATE TABLE IF NOT EXISTS public."shift_definitions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "code" character varying(40) NOT NULL,
  "name" character varying(120) NOT NULL,
  "start_time" time without time zone NOT NULL,
  "end_time" time without time zone NOT NULL,
  "grace_late_minutes" integer DEFAULT 15 NOT NULL,
  "early_departure_minutes" integer DEFAULT 15 NOT NULL,
  "half_day_hours" numeric(4,2) DEFAULT 4.00 NOT NULL,
  "full_day_hours" numeric(4,2) DEFAULT 8.00 NOT NULL,
  "timezone" character varying(64) DEFAULT 'Asia/Kolkata'::character varying NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."slot_reservations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "booking_id" uuid,
  "slot_date" date NOT NULL,
  "slot_time" time without time zone NOT NULL,
  "duration_minutes" integer DEFAULT 30 NOT NULL,
  "status" character varying(20) DEFAULT 'reserved'::character varying NOT NULL,
  "idempotency_key" character varying(160),
  "expires_at" timestamp with time zone NOT NULL,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "service_id" uuid,
  "buffer_before_minutes" integer DEFAULT 0 NOT NULL,
  "buffer_after_minutes" integer DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."solar_inspection_records" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "contract_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "asset_id" uuid NOT NULL,
  "work_occurrence_id" uuid,
  "booking_id" uuid,
  "panel_count_checked" integer NOT NULL,
  "pre_clean_output_kw" numeric(10,2),
  "post_clean_output_kw" numeric(10,2),
  "inverter_status" character varying(30) DEFAULT 'normal'::character varying,
  "hotspot_detected" boolean DEFAULT false NOT NULL,
  "water_used_liters" numeric(10,2),
  "technician_id" uuid,
  "notes" text,
  "inspected_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."solar_installations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "location_id" uuid NOT NULL,
  "panel_count" integer NOT NULL,
  "kw_load" numeric(8,2),
  "notes" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."solar_pricing_tiers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "tier_name" character varying(100) NOT NULL,
  "min_panels" integer NOT NULL,
  "max_panels" integer,
  "per_panel_rate" numeric(10,2) NOT NULL,
  "min_billing_onetime" numeric(10,2) NOT NULL,
  "min_billing_amc" numeric(10,2) NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."solar_verifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL,
  "estimated_panel_count" integer,
  "system_capacity_kw" numeric(10,2),
  "estimate_method" character varying(50) DEFAULT 'customer_declared'::character varying NOT NULL,
  "is_estimate" boolean DEFAULT true NOT NULL,
  "actual_panel_count" integer,
  "verified_by_staff_id" uuid,
  "discrepancy_count" integer DEFAULT 0 NOT NULL,
  "discrepancy_reason" text,
  "approval_status" character varying(30) DEFAULT 'not_required'::character varying NOT NULL,
  "approved_by" character varying(100),
  "approved_at" timestamp with time zone,
  "final_serviced_quantity" integer,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_code" character varying(20) NOT NULL,
  "name" character varying(100) NOT NULL,
  "phone" character varying(10) NOT NULL,
  "photo_url" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "email" character varying(255),
  "date_of_joining" date,
  "aadhar_number" character varying(20),
  "aadhar_front_url" text,
  "aadhar_back_url" text,
  "bank_passbook_url" text,
  "pan_number" character varying(20),
  "pan_card_url" text,
  "driving_license_number" character varying(50),
  "driving_license_url" text,
  "salary" numeric(10,2),
  "weekly_off" character varying(20),
  "work_type" character varying(30) DEFAULT 'dcc_only'::character varying NOT NULL,
  "service_capabilities" jsonb DEFAULT '["daily_car_cleaning"]'::jsonb NOT NULL,
  "designation_id" character varying(64) DEFAULT 'cleaner'::character varying NOT NULL,
  "reports_to_id" uuid,
  "team_name" character varying(100),
  "operational_scope" character varying(150),
  "staff_type_id" uuid,
  "allowed_cities" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "allowed_zones" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "equipment_available" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "max_daily_jobs" integer,
  "can_dcc" boolean DEFAULT false NOT NULL,
  "can_car_wash" boolean DEFAULT false NOT NULL,
  "can_solar" boolean DEFAULT false NOT NULL,
  "can_detailing" boolean DEFAULT false NOT NULL,
  "status" character varying(20) DEFAULT 'Active'::character varying NOT NULL,
  "salary_amount" numeric(10,2),
  "joining_date" date,
  "address" text,
  "documents" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "primary_device_id" text,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "employment_type" character varying(30) DEFAULT 'full_time'::character varying NOT NULL,
  "employment_status" character varying(30) DEFAULT 'active'::character varying NOT NULL,
  "exit_date" date,
  "emergency_contact_name" character varying(120),
  "emergency_contact_phone" character varying(32),
  "emergency_contact_relation" character varying(60)
);
CREATE TABLE IF NOT EXISTS public."staff_advances" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "remaining_balance" numeric(12,2) NOT NULL,
  "recovery_per_period" numeric(12,2) DEFAULT 0 NOT NULL,
  "issued_date" date NOT NULL,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "approved_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "subscription_id" uuid,
  "job_id" uuid,
  "assigned_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "assigned_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "unassigned_at" timestamp with time zone,
  "unassigned_by" character varying(100),
  "is_active" boolean DEFAULT true NOT NULL,
  "reassignment_reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_attendance_locations" (
  "id" integer DEFAULT nextval('staff_attendance_locations_id_seq'::regclass) NOT NULL,
  "name" text NOT NULL,
  "address_text" text,
  "latitude" numeric(10,7) NOT NULL,
  "longitude" numeric(10,7) NOT NULL,
  "radius_meters" integer DEFAULT 50 NOT NULL,
  "applies_to_checkin" boolean DEFAULT false NOT NULL,
  "applies_to_checkout" boolean DEFAULT true NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_attendance_logs" (
  "id" integer DEFAULT nextval('staff_attendance_logs_id_seq'::regclass) NOT NULL,
  "staff_id" uuid NOT NULL,
  "attendance_date" date NOT NULL,
  "status" text DEFAULT 'present'::text NOT NULL,
  "checkin_at" timestamp with time zone,
  "checkin_photo_url" text,
  "checkin_lat" numeric(10,7),
  "checkin_lng" numeric(10,7),
  "checkin_accuracy_m" numeric(8,2),
  "checkin_device_id" text,
  "checkin_device_mismatch" boolean DEFAULT false NOT NULL,
  "checkin_location_id" integer,
  "checkin_location_name" text,
  "checkin_distance_m" numeric(10,2),
  "checkin_geofence_status" text DEFAULT 'not_configured'::text NOT NULL,
  "checkout_at" timestamp with time zone,
  "checkout_photo_url" text,
  "checkout_lat" numeric(10,7),
  "checkout_lng" numeric(10,7),
  "checkout_accuracy_m" numeric(8,2),
  "checkout_device_id" text,
  "checkout_device_mismatch" boolean DEFAULT false NOT NULL,
  "checkout_location_id" integer,
  "checkout_location_name" text,
  "checkout_distance_m" numeric(10,2),
  "checkout_geofence_status" text DEFAULT 'not_configured'::text NOT NULL,
  "checkout_outside_confirmed" boolean DEFAULT false NOT NULL,
  "admin_note" text,
  "updated_by" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "shift_id" uuid,
  "worked_hours" numeric(5,2) DEFAULT 0 NOT NULL,
  "overtime_minutes" integer DEFAULT 0 NOT NULL,
  "late_minutes" integer DEFAULT 0 NOT NULL,
  "early_departure_minutes" integer DEFAULT 0 NOT NULL,
  "is_late" boolean DEFAULT false NOT NULL,
  "is_early_departure" boolean DEFAULT false NOT NULL,
  "verification_status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "verified_by" character varying(100),
  "verified_at" timestamp with time zone,
  "checkin_geofence_id" uuid,
  "checkin_geofence_version" integer,
  "checkin_geofence_outcome" text,
  "checkin_geofence_evaluated_at" timestamp with time zone,
  "checkout_geofence_id" uuid,
  "checkout_geofence_version" integer,
  "checkout_geofence_outcome" text,
  "checkout_geofence_evaluated_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."staff_auth" (
  "staff_id" uuid NOT NULL,
  "pin_hash" character varying(255) NOT NULL,
  "salt" character varying(64),
  "display_pin" character varying(32),
  "failed_attempts" integer DEFAULT 0 NOT NULL,
  "locked_until" timestamp with time zone,
  "last_login_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "pin_length" smallint DEFAULT 6 NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_capability_overrides" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "capability_type" character varying(20) NOT NULL,
  "target_id" uuid NOT NULL,
  "is_allowed" boolean NOT NULL,
  "reason" text NOT NULL,
  "authorized_by" character varying(100) NOT NULL,
  "expires_at" timestamp with time zone,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_compensation_configs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "staff_id" uuid,
  "designation_code" character varying(40),
  "rule_name" character varying(120) NOT NULL,
  "model_type" character varying(30) NOT NULL,
  "base_amount" numeric(12,2) DEFAULT 0 NOT NULL,
  "per_unit_rate" numeric(12,2) DEFAULT 0 NOT NULL,
  "unit_type" character varying(30),
  "overtime_hourly_rate" numeric(10,2) DEFAULT 0 NOT NULL,
  "incentive_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "deduction_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "attendance_adjustment_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "version_number" integer DEFAULT 1 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_designations" (
  "id" character varying(64) NOT NULL,
  "name" character varying(100) NOT NULL,
  "name_hi" character varying(100),
  "description" text,
  "hierarchy_level" integer DEFAULT 1 NOT NULL,
  "is_supervisory" boolean DEFAULT false NOT NULL,
  "authorities" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_system_protected" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_employment_audit_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "event_type" character varying(50) NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "actor" character varying(100) NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_employment_periods" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid,
  "zone_id" uuid,
  "designation_id" uuid,
  "designation_code" character varying(40) DEFAULT 'cleaner'::character varying NOT NULL,
  "employment_type" character varying(30) DEFAULT 'full_time'::character varying NOT NULL,
  "supervisor_id" uuid,
  "joining_date" date NOT NULL,
  "exit_date" date,
  "status" character varying(30) DEFAULT 'active'::character varying NOT NULL,
  "change_reason" text,
  "is_current" boolean DEFAULT true NOT NULL,
  "created_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_kyc_documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "doc_type" character varying(40) NOT NULL,
  "doc_number_masked" character varying(64) NOT NULL,
  "storage_key" character varying(255) NOT NULL,
  "verification_status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "verified_by" character varying(100),
  "verified_at" timestamp with time zone,
  "expires_at" date,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_location_pings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "requested_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "status" character varying(20) DEFAULT 'pending'::character varying NOT NULL,
  "latitude" numeric(10,7),
  "longitude" numeric(10,7),
  "accuracy" numeric(8,2),
  "requested_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "responded_at" timestamp with time zone,
  "expires_at" timestamp with time zone DEFAULT (CURRENT_TIMESTAMP + '00:05:00'::interval) NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_locations" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "latitude" numeric(10,7) NOT NULL,
  "longitude" numeric(10,7) NOT NULL,
  "accuracy" numeric(8,2),
  "altitude" numeric(8,2),
  "speed" numeric(8,2),
  "heading" numeric(6,2),
  "battery_level" numeric(5,2),
  "is_charging" boolean,
  "trigger_type" character varying(30) DEFAULT 'heartbeat'::character varying NOT NULL,
  "captured_at" timestamp with time zone NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "client_event_id" character varying(100),
  "device_id" character varying(100),
  "app_version" character varying(40),
  "network_type" character varying(30),
  "connectivity_status" character varying(20),
  "permission_status" character varying(30),
  "is_valid_fix" boolean DEFAULT true NOT NULL,
  "accuracy_tier" character varying(20)
);
CREATE TABLE IF NOT EXISTS public."staff_operational_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "city_id" uuid NOT NULL,
  "zone_id" uuid,
  "team_name" character varying(80),
  "route_id" uuid,
  "assignment_date" date NOT NULL,
  "shift_id" uuid,
  "supervisor_id" uuid,
  "assignment_type" character varying(20) DEFAULT 'daily'::character varying NOT NULL,
  "substituting_for_staff_id" uuid,
  "acceptance_status" character varying(20) DEFAULT 'assigned'::character varying NOT NULL,
  "accepted_at" timestamp with time zone,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_route_sequences" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "subscription_id" uuid,
  "subscription_vehicle_id" uuid,
  "job_id" uuid,
  "sequence_order" integer NOT NULL,
  "updated_by" character varying(100) DEFAULT 'admin'::character varying NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_service_capabilities" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "service_category_id" character varying(30) NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_stoppages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "latitude" numeric(10,7) NOT NULL,
  "longitude" numeric(10,7) NOT NULL,
  "address_text" text,
  "matched_customer_id" uuid,
  "arrived_at" timestamp with time zone NOT NULL,
  "departed_at" timestamp with time zone,
  "dwell_minutes" numeric(8,2) DEFAULT 0.00 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "stoppage_date" date DEFAULT CURRENT_DATE NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_tracking_current" (
  "staff_id" uuid NOT NULL,
  "last_latitude" numeric(10,7) NOT NULL,
  "last_longitude" numeric(10,7) NOT NULL,
  "last_accuracy" numeric(8,2),
  "last_speed" numeric(8,2),
  "last_heading" numeric(6,2),
  "battery_level" numeric(5,2),
  "is_charging" boolean,
  "last_seen_at" timestamp with time zone NOT NULL,
  "current_status" character varying(30) DEFAULT 'moving'::character varying NOT NULL,
  "today_distance_meters" numeric(12,2) DEFAULT 0.00 NOT NULL,
  "tracking_date" date DEFAULT CURRENT_DATE NOT NULL,
  "current_stoppage_id" uuid,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "last_received_at" timestamp with time zone,
  "last_heartbeat_at" timestamp with time zone,
  "device_id" character varying(100),
  "previous_device_id" character varying(100),
  "device_changed_at" timestamp with time zone,
  "app_version" character varying(40),
  "network_type" character varying(30),
  "connectivity_status" character varying(20),
  "permission_status" character varying(30),
  "accuracy_tier" character varying(20)
);
CREATE TABLE IF NOT EXISTS public."staff_tracking_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "job_id" uuid,
  "event_type" character varying(40) NOT NULL,
  "severity" character varying(20) DEFAULT 'info'::character varying NOT NULL,
  "title" character varying(160) NOT NULL,
  "details" text,
  "latitude" numeric(10,7),
  "longitude" numeric(10,7),
  "distance_meters" numeric(10,2),
  "accuracy_meters" numeric(8,2),
  "duration_minutes" numeric(8,2),
  "is_active" boolean DEFAULT true NOT NULL,
  "acknowledged_at" timestamp with time zone,
  "acknowledged_by" character varying(100),
  "event_date" date DEFAULT CURRENT_DATE NOT NULL,
  "occurred_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "resolved_at" timestamp with time zone,
  "metadata" jsonb
);
CREATE TABLE IF NOT EXISTS public."staff_type_addon_capabilities" (
  "staff_type_id" uuid NOT NULL,
  "addon_id" uuid NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_type_service_capabilities" (
  "staff_type_id" uuid NOT NULL,
  "service_id" uuid NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_types" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" character varying(64) NOT NULL,
  "name" character varying(120) NOT NULL,
  "description" text,
  "default_service_capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "default_addon_capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "equipment_requirements" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "operational_restrictions" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."staff_weekly_off_schedules" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "staff_id" uuid NOT NULL,
  "shift_id" uuid,
  "weekly_off_days" integer[] DEFAULT '{0}'::integer[] NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "created_by" character varying(100) NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."subscription_vehicles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "subscription_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "vehicle_id" uuid NOT NULL,
  "location_id" uuid,
  "schedule_tag" character varying(20) DEFAULT 'daily'::character varying NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."subscriptions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "service_category_id" character varying(30) DEFAULT 'daily_car_cleaning'::character varying NOT NULL,
  "package_name" character varying(100) DEFAULT 'Daily Clean'::character varying NOT NULL,
  "packages_purchased" integer DEFAULT 1 NOT NULL,
  "rotation_type" character varying(30) DEFAULT 'none'::character varying NOT NULL,
  "rotation_notes" text,
  "status" character varying(20) DEFAULT 'active'::character varying NOT NULL,
  "start_date" date DEFAULT CURRENT_DATE NOT NULL,
  "end_date" date,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "stopped_at" timestamp with time zone,
  "stopped_reason" character varying(255),
  "stopped_by" character varying(100),
  "frequency_quota" character varying(100),
  "hybrid_membership_id" uuid
);
CREATE TABLE IF NOT EXISTS public."user_business_unit_access" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "admin_user_id" uuid NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "role_scope" character varying(30) NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."user_city_access" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "admin_user_id" uuid NOT NULL,
  "city_id" uuid NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "granted_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "revoked_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."user_zone_access" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "admin_user_id" uuid NOT NULL,
  "zone_id" uuid NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "granted_by" character varying(100),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "revoked_at" timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public."vehicle_segments" (
  "code" character varying(40) NOT NULL,
  "label" character varying(120) NOT NULL,
  "label_hi" character varying(120),
  "description" text,
  "sort_order" integer DEFAULT 10 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."vehicles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "default_location_id" uuid,
  "registration_no" character varying(20) NOT NULL,
  "brand_or_model" character varying(100),
  "vehicle_type" character varying(30) DEFAULT 'Car'::character varying NOT NULL,
  "photo_url" text,
  "photo_storage_key" character varying(255),
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "deleted_at" timestamp with time zone,
  "car_make" character varying(100),
  "car_color" character varying(50),
  "seater_type" character varying(20),
  "location_id" uuid,
  "car_model" character varying(100)
);
CREATE TABLE IF NOT EXISTS public."work_assignments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "work_occurrence_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "assignment_type" character varying(20) DEFAULT 'primary'::character varying NOT NULL,
  "assigned_by" character varying(100),
  "assigned_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."work_occurrences" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "business_unit_id" uuid,
  "city_id" uuid,
  "zone_id" uuid,
  "scheduled_date" date NOT NULL,
  "scheduled_time" time without time zone,
  "assigned_staff_id" uuid,
  "work_status" character varying(30) DEFAULT 'unassigned'::character varying NOT NULL,
  "cycle_start" date,
  "cycle_end" date,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "contract_id" uuid
);
CREATE TABLE IF NOT EXISTS public."work_substitution_history" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "work_occurrence_id" uuid NOT NULL,
  "original_staff_id" uuid NOT NULL,
  "substitute_staff_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "authorized_by" character varying(100) NOT NULL,
  "effective_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "preserves_original_ownership" boolean DEFAULT true NOT NULL
);
CREATE TABLE IF NOT EXISTS public."write_off_records" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "business_unit_id" uuid NOT NULL,
  "customer_id" uuid NOT NULL,
  "invoice_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "reason" text NOT NULL,
  "ledger_entry_id" uuid,
  "approved_by" character varying(100) NOT NULL,
  "idempotency_key" character varying(160),
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
CREATE TABLE IF NOT EXISTS public."zones" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "city_id" uuid NOT NULL,
  "code" character varying(64) NOT NULL,
  "name" character varying(120) NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
  "updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_pkey' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_pkey" PRIMARY KEY (version); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_pkey" PRIMARY KEY (addon_id, service_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notification_reads_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notification_reads" ADD CONSTRAINT "admin_notification_reads_pkey" PRIMARY KEY (notification_id, recipient_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_config_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_config" ADD CONSTRAINT "admin_push_config_pkey" PRIMARY KEY (config_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_settings_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."app_settings" ADD CONSTRAINT "app_settings_pkey" PRIMARY KEY (key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY (bucket_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_types" ADD CONSTRAINT "leave_types_pkey" PRIMARY KEY (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_calendar_audit_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_calendar_audit_logs" ADD CONSTRAINT "operating_calendar_audit_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_categories_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_categories" ADD CONSTRAINT "service_categories_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_pkey" PRIMARY KEY (staff_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_pkey" PRIMARY KEY (staff_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_pkey" PRIMARY KEY (staff_type_id, addon_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_pkey" PRIMARY KEY (staff_type_id, service_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_pkey" PRIMARY KEY (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_pkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_pkey" PRIMARY KEY (id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_addon_version_num' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "uq_addon_version_num" UNIQUE (addon_id, version_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_addon_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_addon_code_key" UNIQUE (addon_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_endpoint_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_endpoint_key" UNIQUE (endpoint); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_token_hash_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_token_hash_key" UNIQUE (token_hash); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_username_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_username_key" UNIQUE (username); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_token_hash_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_token_hash_key" UNIQUE (token_hash); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_booking_consumables_booking_svc' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "uq_booking_consumables_booking_svc" UNIQUE (booking_id, service_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_contract_number_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_contract_number_key" UNIQUE (contract_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_customer_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_customer_code_key" UNIQUE (customer_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_client_mutation_id_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_client_mutation_id_key" UNIQUE (client_mutation_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_dcc_daily_jobs_date_vehicle' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "uq_dcc_daily_jobs_date_vehicle" UNIQUE (job_date, vehicle_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_doc_seq_bu_fy_type' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "uq_doc_seq_bu_fy_type" UNIQUE (business_unit_id, financial_year, doc_type); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_entity_marketing_tag' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "uq_entity_marketing_tag" UNIQUE (entity_type, entity_id, tag_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_transaction_ref_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_transaction_ref_key" UNIQUE (transaction_ref); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_membership_id_component_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_membership_id_component_key_key" UNIQUE (membership_id, component_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_componen_renewal_id_component_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_componen_renewal_id_component_key_key" UNIQUE (renewal_id, component_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_membership_id_period_start_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_membership_id_period_start_key" UNIQUE (membership_id, period_start); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_package_code_version_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_package_code_version_key" UNIQUE (package_code, version); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_idempotency_scope_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "uq_idempotency_scope_key" UNIQUE (scope, idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_invoice_number_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_invoice_number_key" UNIQUE (invoice_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_conversion_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_conversion_idempotency_key_key" UNIQUE (conversion_idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_lead_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_lead_code_key" UNIQUE (lead_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_legacy_mapping' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "uq_legacy_mapping" UNIQUE (legacy_type, legacy_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_package_addon' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "uq_package_addon" UNIQUE (package_id, addon_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_package_items_pkg_svc' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "uq_package_items_pkg_svc" UNIQUE (package_id, service_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_package_version_num' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "uq_package_version_num" UNIQUE (package_id, version_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_package_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_package_code_key" UNIQUE (package_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_receipt_number_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_receipt_number_key" UNIQUE (receipt_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_business_unit_id_period_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_business_unit_id_period_code_key" UNIQUE (business_unit_id, period_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_sale_reference_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_sale_reference_key" UNIQUE (sale_reference); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_receiving_accounts_bu_name' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "uq_receiving_accounts_bu_name" UNIQUE (business_unit_id, name); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_refund_number_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_refund_number_key" UNIQUE (refund_number); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_locations_id_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "uq_locations_id_customer" UNIQUE (id, customer_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_client_mutation_id_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_client_mutation_id_key" UNIQUE (client_mutation_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_service_version' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "uq_service_version" UNIQUE (service_id, version); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_service_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_service_code_key" UNIQUE (service_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_business_unit_id_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_business_unit_id_code_key" UNIQUE (business_unit_id, code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_solar_id_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "uq_solar_id_customer" UNIQUE (id, customer_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_tier_name_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_tier_name_key" UNIQUE (tier_name); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_job_id_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_job_id_key" UNIQUE (job_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_staff_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_staff_code_key" UNIQUE (staff_code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_staff_id_attendance_date_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_staff_id_attendance_date_key" UNIQUE (staff_id, attendance_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_staff_route_order' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "uq_staff_route_order" UNIQUE (staff_id, sequence_order); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_staff_service_capability' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "uq_staff_service_capability" UNIQUE (staff_id, service_category_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_code_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_code_key" UNIQUE (code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sub_vehicle' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "uq_sub_vehicle" UNIQUE (subscription_id, vehicle_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_subscriptions_id_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "uq_subscriptions_id_customer" UNIQUE (id, customer_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_bu_access' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "uq_user_bu_access" UNIQUE (admin_user_id, business_unit_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_city_access' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "uq_user_city_access" UNIQUE (admin_user_id, city_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_user_zone_access' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "uq_user_zone_access" UNIQUE (admin_user_id, zone_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_vehicles_id_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "uq_vehicles_id_customer" UNIQUE (id, customer_id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_work_occ_booking_date' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "uq_work_occ_booking_date" UNIQUE (booking_id, scheduled_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_idempotency_key_key' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_idempotency_key_key" UNIQUE (idempotency_key); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_zone_city_code' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "uq_zone_city_code" UNIQUE (city_id, code); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_check" CHECK (max_qty >= min_qty); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_min_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_min_qty_check" CHECK (min_qty >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying, 'published'::character varying, 'retired'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_version_number_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_version_number_check" CHECK (version_number > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_default_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_default_price_check" CHECK (default_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_default_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_default_quantity_check" CHECK (default_quantity >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_execution_mode_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_execution_mode_check" CHECK (execution_mode::text = ANY (ARRAY['per_main_service'::character varying::text, 'during_main_service'::character varying::text, 'separate_job'::character varying::text, 'customer_redemption'::character varying::text, 'scheduled_independently'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_expected_duration_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_expected_duration_minutes_check" CHECK (expected_duration_minutes > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_pricing_model_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_pricing_model_check" CHECK (pricing_model::text = ANY (ARRAY['fixed'::character varying::text, 'vehicle_segment'::character varying::text, 'per_unit'::character varying::text, 'per_panel'::character varying::text, 'pricing_bands'::character varying::text, 'minimum_charge'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying::text, 'active'::character varying::text, 'retired'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_validity_days_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_validity_days_check" CHECK (validity_days IS NULL OR validity_days > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_version_check" CHECK (version >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_severity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_severity_check" CHECK (severity::text = ANY (ARRAY['info'::character varying, 'warning'::character varying, 'high'::character varying, 'critical'::character varying, 'error'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_admin_notifications_message_nonempty' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "chk_admin_notifications_message_nonempty" CHECK (TRIM(BOTH FROM message) <> ''::text); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_admin_notifications_title_nonempty' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "chk_admin_notifications_title_nonempty" CHECK (TRIM(BOTH FROM title) <> ''::text); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_action_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_action_check" CHECK (action = ANY (ARRAY['create'::text, 'update'::text, 'activate'::text, 'deactivate'::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_version_check" CHECK (version >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_latitude_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_latitude_check" CHECK (latitude >= '-90'::integer::numeric AND latitude <= 90::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_longitude_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_longitude_check" CHECK (longitude >= '-180'::integer::numeric AND longitude <= 180::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_max_accuracy_meters_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_max_accuracy_meters_check" CHECK (max_accuracy_meters > 0 AND max_accuracy_meters <= 5000); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_radius_meters_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_radius_meters_check" CHECK (radius_meters > 0 AND radius_meters <= 50000); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_status_check" CHECK (status = ANY (ARRAY['active'::text, 'inactive'::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_version_check" CHECK (version >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_geofence_effective_range' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "chk_geofence_effective_range" CHECK (effective_until IS NULL OR effective_until > effective_from); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_geofence_nonzero_coords' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "chk_geofence_nonzero_coords" CHECK (NOT (latitude = 0::numeric AND longitude = 0::numeric)); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_geofence_zone_requires_city' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "chk_geofence_zone_requires_city" CHECK (zone_id IS NULL OR city_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_attempt_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_attempt_count_check" CHECK (attempt_count >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_quantity_check" CHECK (quantity >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_unit_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_unit_price_check" CHECK (unit_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_cadence_mode_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_cadence_mode_check" CHECK (cadence_mode::text = ANY (ARRAY['dcc_recurring'::character varying::text, 'cadence_scheduled'::character varying::text, 'credit_pack'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_consumed_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_consumed_qty_check" CHECK (consumed_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_frequency_check" CHECK (frequency IS NULL OR (frequency::text = ANY (ARRAY['daily'::character varying, 'alternate'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'semi_annual'::character varying, 'annual'::character varying, 'one_time'::character varying]::text[]))); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_interval_days_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_interval_days_check" CHECK (interval_days IS NULL OR interval_days > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_reserved_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_reserved_qty_check" CHECK (reserved_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_service_category_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_service_category_check" CHECK (service_category::text = ANY (ARRAY['dcc'::character varying::text, 'car_wash'::character varying::text, 'solar'::character varying::text, 'detailing'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'exhausted'::character varying::text, 'expired'::character varying::text, 'cancelled'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_total_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_total_qty_check" CHECK (total_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_asset_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_asset_type_check" CHECK (asset_type::text = ANY (ARRAY['vehicle'::character varying::text, 'solar'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_due_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_due_amount_check" CHECK (due_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_frequency_check" CHECK (frequency IS NULL OR (frequency::text = ANY (ARRAY['daily'::character varying, 'alternate'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'semi_annual'::character varying, 'annual'::character varying, 'one_time'::character varying]::text[]))); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_paid_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_paid_amount_check" CHECK (paid_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_remaining_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_remaining_count_check" CHECK (remaining_count >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'expired'::character varying::text, 'cancelled'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_total_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_total_amount_check" CHECK (total_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_total_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_total_count_check" CHECK (total_count >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_asset_match' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "chk_bookings_asset_match" CHECK (asset_type::text = 'vehicle'::text AND vehicle_id IS NOT NULL AND solar_id IS NULL OR asset_type::text = 'solar'::text AND solar_id IS NOT NULL AND vehicle_id IS NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "chk_bookings_dates" CHECK (end_date IS NULL OR end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_hist_class' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "chk_bookings_hist_class" CHECK (historical_classification::text = ANY (ARRAY['verified'::character varying::text, 'legacy_unverified'::character varying::text, 'legacy_unassigned'::character varying::text, 'unpaid'::character varying::text, 'excluded'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_package_or_service' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "chk_bookings_package_or_service" CHECK (package_id IS NOT NULL OR service_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_bookings_payment_status_v2' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "chk_bookings_payment_status_v2" CHECK (payment_status::text = ANY (ARRAY['paid'::character varying::text, 'unpaid'::character varying::text, 'partial'::character varying::text, 'overpaid'::character varying::text, 'refund_pending'::character varying::text, 'refunded'::character varying::text, 'legacy_unverified'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying, 'scheduled'::character varying, 'fulfilled'::character varying, 'settled'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_amendment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_amendment_type_check" CHECK (amendment_type::text = ANY (ARRAY['upgrade'::character varying, 'downgrade'::character varying, 'addon_attach'::character varying, 'schedule_change'::character varying, 'asset_update'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_assignment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_assignment_type_check" CHECK (assignment_type::text = ANY (ARRAY['primary'::character varying, 'temp_cover'::character varying, 'reassigned'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contract_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "chk_contract_dates" CHECK (end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_asset_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_asset_type_check" CHECK (asset_type::text = ANY (ARRAY['vehicle'::character varying, 'solar_installation'::character varying, 'other'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_billing_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_billing_frequency_check" CHECK (billing_frequency::text = ANY (ARRAY['one_time'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'semi_annual'::character varying, 'annual'::character varying, 'custom'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_contract_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_contract_type_check" CHECK (contract_type::text = ANY (ARRAY['dcc'::character varying, 'solar_amc'::character varying, 'detailing_amc'::character varying, 'custom'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_service_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_service_frequency_check" CHECK (service_frequency::text = ANY (ARRAY['daily'::character varying, 'alternate'::character varying, 'weekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'semi_annual'::character varying, 'annual'::character varying, 'one_time'::character varying, 'custom'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying, 'quoted'::character varying, 'pending_confirmation'::character varying, 'active'::character varying, 'suspended'::character varying, 'on_hold'::character varying, 'expired'::character varying, 'renewal_pending'::character varying, 'renewed'::character varying, 'cancelled'::character varying, 'terminated'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_version_number_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_version_number_check" CHECK (version_number >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_entitlement_balance' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "chk_entitlement_balance" CHECK (remaining_quantity = (total_quantity - redeemed_quantity)); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_package_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "chk_package_dates" CHECK (expiry_date >= purchase_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_redemption_limit' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "chk_redemption_limit" CHECK (redeemed_quantity <= total_quantity); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_payment_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_payment_status_check" CHECK (payment_status::text = ANY (ARRAY['paid'::character varying::text, 'pending'::character varying::text, 'partial'::character varying::text, 'waived'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_redeemed_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_redeemed_quantity_check" CHECK (redeemed_quantity >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_remaining_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_remaining_quantity_check" CHECK (remaining_quantity >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'pending_activation'::character varying::text, 'exhausted'::character varying::text, 'expired'::character varying::text, 'cancelled'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_total_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_total_quantity_check" CHECK (total_quantity > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_validity_months_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_validity_months_check" CHECK (validity_months > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_customer_active_deleted' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "chk_customer_active_deleted" CHECK (deleted_at IS NULL OR is_active = false); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_frequency_check" CHECK (frequency::text = ANY (ARRAY['daily'::character varying::text, 'alternate'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_status_check" CHECK (status::text = ANY (ARRAY['auto_generated'::character varying::text, 'completed'::character varying::text, 'car_not_available'::character varying::text, 'missed'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_role_key_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_role_key_check" CHECK (role_key::text = ANY (ARRAY['superadmin'::character varying, 'business_unit_admin'::character varying, 'city_manager'::character varying, 'finance_admin'::character varying, 'supervisor'::character varying, 'cleaner'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_doc_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_doc_type_check" CHECK (doc_type::text = ANY (ARRAY['receipt'::character varying::text, 'invoice'::character varying::text, 'credit_note'::character varying::text, 'refund'::character varying::text, 'estimate'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_last_seq_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_last_seq_check" CHECK (last_seq >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_retry_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_retry_count_check" CHECK (retry_count >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying, 'processing'::character varying, 'dispatched'::character varying, 'failed'::character varying, 'dead_letter'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_entitlement_ledger_balance' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "chk_entitlement_ledger_balance" CHECK (remaining_qty = (purchased_qty + adjusted_qty - reserved_qty - consumed_qty - expired_qty - refunded_qty)); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_entitlement_target' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "chk_entitlement_target" CHECK (service_id IS NOT NULL OR addon_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_consumed_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_consumed_qty_check" CHECK (consumed_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_entitlement_kind_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_entitlement_kind_check" CHECK (entitlement_kind::text = ANY (ARRAY['dcc_daily'::character varying::text, 'wash_credit'::character varying::text, 'solar_visit'::character varying::text, 'detailing_visit'::character varying::text, 'addon_credit'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_expired_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_expired_qty_check" CHECK (expired_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_purchased_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_purchased_qty_check" CHECK (purchased_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_refunded_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_refunded_qty_check" CHECK (refunded_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_remaining_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_remaining_qty_check" CHECK (remaining_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_reserved_qty_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_reserved_qty_check" CHECK (reserved_qty >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'exhausted'::character varying::text, 'expired'::character varying::text, 'cancelled'::character varying::text, 'suspended'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_balance_after_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_balance_after_check" CHECK (balance_after >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_entry_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_entry_type_check" CHECK (entry_type::text = ANY (ARRAY['purchase'::character varying::text, 'reserve'::character varying::text, 'release'::character varying::text, 'consume'::character varying::text, 'expire'::character varying::text, 'adjust'::character varying::text, 'refund'::character varying::text, 'reverse'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_event_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_event_type_check" CHECK (event_type::text = ANY (ARRAY['reserved'::character varying, 'started'::character varying, 'completed'::character varying, 'consumed'::character varying, 'cancelled'::character varying, 'rescheduled'::character varying, 'released'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_entity_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_entity_type_check" CHECK (entity_type::text = ANY (ARRAY['service'::character varying::text, 'package'::character varying::text, 'addon'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_direction_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_direction_check" CHECK (direction::text = ANY (ARRAY['debit'::character varying, 'credit'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_entry_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_entry_type_check" CHECK (entry_type::text = ANY (ARRAY['customer_charge'::character varying, 'booking_charge'::character varying, 'contract_charge'::character varying, 'manual_payment'::character varying, 'payment_allocation'::character varying, 'allocation_reversal'::character varying, 'advance_receipt'::character varying, 'advance_adjustment'::character varying, 'refund'::character varying, 'credit_note'::character varying, 'debit_note'::character varying, 'adjustment'::character varying, 'write_off'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_source_document_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_source_document_type_check" CHECK (source_document_type::text = ANY (ARRAY['booking'::character varying, 'contract'::character varying, 'invoice'::character varying, 'payment'::character varying, 'refund'::character varying, 'credit_note'::character varying, 'debit_note'::character varying, 'write_off'::character varying, 'adjustment'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_rate_pct_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_rate_pct_check" CHECK (rate_pct IS NULL OR rate_pct >= 0::numeric AND rate_pct <= 100::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_rounding_mode_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_rounding_mode_check" CHECK (rounding_mode::text = ANY (ARRAY['paise'::character varying, 'nearest_rupee'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_tax_mode_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_tax_mode_check" CHECK (tax_mode::text = ANY (ARRAY['exclusive'::character varying, 'inclusive'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_policy_override_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_policy_override_check" CHECK (policy_override IS NULL OR (policy_override::text = ANY (ARRAY['skip'::character varying::text, 'carry_forward'::character varying::text, 'reschedule_next'::character varying::text]))); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_engine_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_engine_check" CHECK (engine::text = ANY (ARRAY['DCC'::character varying::text, 'SEE'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying::text, 'provisioning'::character varying::text, 'active'::character varying::text, 'provisioned'::character varying::text, 'failed'::character varying::text, 'retrying'::character varying::text, 'reconciliation_required'::character varying::text, 'cancelled'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_engine_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_engine_check" CHECK (engine::text = ANY (ARRAY['DCC'::character varying::text, 'SEE'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying::text, 'provisioning'::character varying::text, 'active'::character varying::text, 'failed'::character varying::text, 'reconciliation_required'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_amount_check" CHECK (amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying::text, 'provisioning'::character varying::text, 'active'::character varying::text, 'failed'::character varying::text, 'reconciliation_required'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_status_check" CHECK (status::text = ANY (ARRAY['pending_provisioning'::character varying::text, 'provisioning'::character varying::text, 'active'::character varying::text, 'renewal_pending'::character varying::text, 'provisioning_failed'::character varying::text, 'reconciliation_required'::character varying::text, 'cancellation_pending'::character varying::text, 'cancelled'::character varying::text, 'expired'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_billing_cycle_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_billing_cycle_check" CHECK (billing_cycle::text = ANY (ARRAY['monthly'::character varying::text, 'quarterly'::character varying::text, 'annual'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_price_check" CHECK (price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying::text, 'active'::character varying::text, 'retired'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_validity_unit_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_validity_unit_check" CHECK (validity_unit::text = ANY (ARRAY['days'::character varying::text, 'months'::character varying::text, 'years'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_validity_value_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_validity_value_check" CHECK (validity_value > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_version_check" CHECK (version > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_status_check" CHECK (status::text = ANY (ARRAY['in_progress'::character varying, 'completed'::character varying, 'failed'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_discount_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_discount_amount_check" CHECK (discount_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_line_total_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_line_total_check" CHECK (line_total >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_quantity_check" CHECK (quantity > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_tax_rate_pct_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_tax_rate_pct_check" CHECK (tax_rate_pct >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_taxable_value_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_taxable_value_check" CHECK (taxable_value >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_unit_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_unit_price_check" CHECK (unit_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_invoice_receivable_invariant' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "chk_invoice_receivable_invariant" CHECK (total_amount = (allocated_amount + credited_amount + written_off_amount + outstanding_balance)); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_allocated_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_allocated_amount_check" CHECK (allocated_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_billing_trigger_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_billing_trigger_check" CHECK (billing_trigger::text = ANY (ARRAY['post_completion'::character varying, 'periodic_contract'::character varying, 'advance'::character varying, 'one_time'::character varying, 'cancellation_charge'::character varying, 'adjustment'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_cgst_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_cgst_amount_check" CHECK (cgst_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_credited_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_credited_amount_check" CHECK (credited_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_discount_amount_check" CHECK (discount_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_doc_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_doc_type_check" CHECK (doc_type::text = ANY (ARRAY['tax_invoice'::character varying, 'advance_receipt'::character varying, 'credit_note'::character varying, 'debit_note'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_igst_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_igst_amount_check" CHECK (igst_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_outstanding_balance_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_outstanding_balance_check" CHECK (outstanding_balance >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_sgst_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_sgst_amount_check" CHECK (sgst_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying, 'issued'::character varying, 'cancelled'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_subtotal_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_subtotal_check" CHECK (subtotal >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_taxable_value_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_taxable_value_check" CHECK (taxable_value >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_total_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_total_amount_check" CHECK (total_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_written_off_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_written_off_amount_check" CHECK (written_off_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_status_check" CHECK (status::text = ANY (ARRAY['running'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'skipped'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_lead_stage_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_lead_stage_check" CHECK (lead_stage::text = ANY (ARRAY['new'::character varying, 'contacted'::character varying, 'qualified'::character varying, 'quote_sent'::character varying, 'negotiating'::character varying, 'converted'::character varying, 'lost'::character varying, 'archived'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_leave_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "chk_leave_dates" CHECK (end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_days_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_days_count_check" CHECK (days_count > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'cancelled'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_entity_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_entity_type_check" CHECK (entity_type::text = ANY (ARRAY['service'::character varying::text, 'package'::character varying::text, 'addon'::character varying::text, 'execution_proof'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_height_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_height_check" CHECK (height IS NULL OR height > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_media_slot_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_media_slot_check" CHECK (media_slot::text = ANY (ARRAY['square_1_1'::character varying::text, 'rectangle_4_3'::character varying::text, 'gallery'::character varying::text, 'before_proof'::character varying::text, 'after_proof'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_visibility_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_visibility_check" CHECK (visibility::text = ANY (ARRAY['public'::character varying::text, 'internal'::character varying::text, 'customer_only'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_width_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_width_check" CHECK (width IS NULL OR width > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_hourly_capacity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_hourly_capacity_check" CHECK (hourly_capacity >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_slot_step_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_slot_step_minutes_check" CHECK (slot_step_minutes >= 5); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_closure_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "chk_closure_dates" CHECK (end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_closure_policy_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_closure_policy_check" CHECK (closure_policy IS NULL OR (closure_policy::text = ANY (ARRAY['exclude'::character varying, 'reschedule'::character varying, 'carry_forward'::character varying]::text[]))); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_override_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_override_price_check" CHECK (override_price IS NULL OR override_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_quantity_check" CHECK (quantity >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_benefit_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_benefit_type_check" CHECK (benefit_type::text = ANY (ARRAY['primary'::character varying::text, 'included_service'::character varying::text, 'wash_credit'::character varying::text, 'visit_credit'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_quantity_check" CHECK (quantity >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_validity_override_days_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_validity_override_days_check" CHECK (validity_override_days IS NULL OR validity_override_days > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_duration_months_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_duration_months_check" CHECK (duration_months IS NULL OR duration_months > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_frequency_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_frequency_check" CHECK (frequency IS NULL OR (frequency::text = ANY (ARRAY['daily'::character varying, 'alternate'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'semi_annual'::character varying, 'annual'::character varying, 'one_time'::character varying]::text[]))); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_quantity_check" CHECK (quantity > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_min_charge_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_min_charge_check" CHECK (min_charge >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_pricing_model_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_pricing_model_check" CHECK (pricing_model::text = ANY (ARRAY['fixed'::character varying::text, 'vehicle_segment'::character varying::text, 'per_unit'::character varying::text, 'per_panel'::character varying::text, 'pricing_bands'::character varying::text, 'minimum_charge'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_unit_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_unit_price_check" CHECK (unit_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_redemption_balance' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "chk_redemption_balance" CHECK (balance_after = (balance_before - quantity_redeemed)); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_balance_after_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_balance_after_check" CHECK (balance_after >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_balance_before_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_balance_before_check" CHECK (balance_before >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_quantity_redeemed_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_quantity_redeemed_check" CHECK (quantity_redeemed > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying, 'published'::character varying, 'retired'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_validity_days_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_validity_days_check" CHECK (validity_days > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_version_number_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_version_number_check" CHECK (version_number > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pkg_effective_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "chk_pkg_effective_dates" CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_base_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_base_price_check" CHECK (base_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_pricing_model_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_pricing_model_check" CHECK (pricing_model::text = ANY (ARRAY['fixed'::character varying::text, 'vehicle_segment'::character varying::text, 'per_unit'::character varying::text, 'per_panel'::character varying::text, 'pricing_bands'::character varying::text, 'minimum_charge'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying::text, 'active'::character varying::text, 'retired'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_validity_unit_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_validity_unit_check" CHECK (validity_unit::text = ANY (ARRAY['days'::character varying::text, 'months'::character varying::text, 'years'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_validity_value_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_validity_value_check" CHECK (validity_value > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_version_check" CHECK (version >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_allocated_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_allocated_amount_check" CHECK (allocated_amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'reversed'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_event_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_event_type_check" CHECK (event_type::text = ANY (ARRAY['false_confirmation_reversal'::character varying::text, 'bank_upi_bounce'::character varying::text, 'data_entry_reversal'::character varying::text, 'account_reclassification'::character varying::text, 'date_correction'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_event_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_event_type_check" CHECK (event_type::text = ANY (ARRAY['submitted_by_staff'::character varying::text, 'confirmed_by_admin'::character varying::text, 'rejected_by_admin'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_payment_mode_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_payment_mode_check" CHECK (payment_mode::text = ANY (ARRAY['cash'::character varying::text, 'upi'::character varying::text, 'netbanking'::character varying::text, 'bank_transfer'::character varying::text, 'online'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_verification_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_verification_status_check" CHECK (verification_status::text = ANY (ARRAY['pending_verification'::character varying::text, 'confirmed'::character varying::text, 'rejected'::character varying::text, 'reversed'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_earning_component_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_earning_component_type_check" CHECK (earning_component_type::text = ANY (ARRAY['base_salary'::character varying, 'daily_wage'::character varying, 'per_job_fee'::character varying, 'per_car_fee'::character varying, 'per_service_fee'::character varying, 'overtime'::character varying, 'incentive_bonus'::character varying, 'reimbursement'::character varying, 'deduction'::character varying, 'advance_recovery'::character varying, 'adjustment'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying, 'voided'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payroll_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "chk_payroll_dates" CHECK (end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_period_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_period_type_check" CHECK (period_type::text = ANY (ARRAY['monthly'::character varying, 'custom'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying, 'calculated'::character varying, 'pending_approval'::character varying, 'approved'::character varying, 'finalized'::character varying, 'partially_settled'::character varying, 'settled'::character varying, 'reversed'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_base_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_base_price_check" CHECK (base_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_discount_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_discount_amount_check" CHECK (discount_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_final_price_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_final_price_check" CHECK (final_price >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'completed'::character varying::text, 'expired'::character varying::text, 'cancelled'::character varying::text, 'refunded'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_account_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_account_type_check" CHECK (account_type::text = ANY (ARRAY['cash'::character varying::text, 'bank'::character varying::text, 'upi'::character varying::text, 'wallet'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_status_check" CHECK (status::text = ANY (ARRAY['requested'::character varying, 'approved'::character varying, 'rejected'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_sequence_order_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_sequence_order_check" CHECK (sequence_order > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_route_temp_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "chk_route_temp_dates" CHECK (end_date >= start_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_route_status' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "chk_route_status" CHECK (status::text = ANY (ARRAY['active'::character varying::text, 'inactive'::character varying::text, 'archived'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payment_method_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payment_method_check" CHECK (payment_method::text = ANY (ARRAY['bank_transfer'::character varying, 'upi'::character varying, 'cash'::character varying, 'other'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_verification_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_verification_status_check" CHECK (verification_status::text = ANY (ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_outcome_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_outcome_check" CHECK (outcome::text = ANY (ARRAY['in_progress'::character varying::text, 'completed'::character varying::text, 'failed'::character varying::text, 'no_show'::character varying::text, 'unable_to_complete'::character varying::text, 'partial_exception'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_carry_forward_policy_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_carry_forward_policy_check" CHECK (carry_forward_policy::text = ANY (ARRAY['none'::character varying::text, 'max_1'::character varying::text, 'within_cycle'::character varying::text, 'unlimited'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_frequency_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_frequency_type_check" CHECK (frequency_type::text = ANY (ARRAY['one_time'::character varying::text, 'daily'::character varying::text, 'alternate_days'::character varying::text, 'weekly'::character varying::text, 'every_n_days'::character varying::text, 'every_15_days'::character varying::text, 'twice_per_month'::character varying::text, 'monthly'::character varying::text, 'every_n_months'::character varying::text, 'specific_weekdays'::character varying::text, 'specific_dates'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_interval_unit_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_interval_unit_check" CHECK (interval_unit::text = ANY (ARRAY['once'::character varying::text, 'day'::character varying::text, 'week'::character varying::text, 'month'::character varying::text, 'year'::character varying::text, 'custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_interval_value_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_interval_value_check" CHECK (interval_value >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_missed_visit_policy_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_missed_visit_policy_check" CHECK (missed_visit_policy::text = ANY (ARRAY['skip'::character varying::text, 'carry_forward'::character varying::text, 'reschedule_next'::character varying::text, 'expire'::character varying::text, 'credit_back'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_status_check" CHECK (status::text = ANY (ARRAY['pending'::character varying::text, 'in_progress'::character varying::text, 'completed'::character varying::text, 'skipped_exception'::character varying::text, 'cancelled'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_booking_source_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_booking_source_check" CHECK (booking_source::text = ANY (ARRAY['admin'::character varying::text, 'customer_request'::character varying::text, 'verbal'::character varying::text, 'call_center'::character varying::text, 'app'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_duration_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_duration_minutes_check" CHECK (duration_minutes IS NULL OR duration_minutes > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_payment_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_payment_status_check" CHECK (payment_status::text = ANY (ARRAY['paid'::character varying::text, 'unpaid'::character varying::text, 'pending'::character varying::text, 'package_covered'::character varying::text, 'partial'::character varying::text, 'waived'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_service_date_ist_match' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "chk_service_date_ist_match" CHECK (service_date = (completed_at_device AT TIME ZONE 'Asia/Kolkata'::text)::date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_service_logs_staff_or_job' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "chk_service_logs_staff_or_job" CHECK (staff_id IS NOT NULL OR job_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_buffer_after_nonneg' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "chk_services_buffer_after_nonneg" CHECK (buffer_after_minutes >= 0 AND buffer_after_minutes <= 240); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_buffer_before_nonneg' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "chk_services_buffer_before_nonneg" CHECK (buffer_before_minutes >= 0 AND buffer_before_minutes <= 240); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_duration_minutes_positive' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "chk_services_duration_minutes_positive" CHECK (duration_minutes IS NULL OR duration_minutes > 0 AND duration_minutes <= 1440); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_required_team_size_positive' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "chk_services_required_team_size_positive" CHECK (required_team_size IS NULL OR required_team_size > 0 AND required_team_size <= 20); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_expected_duration_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_expected_duration_minutes_check" CHECK (expected_duration_minutes > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_service_model_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_service_model_check" CHECK (service_model::text = ANY (ARRAY['recurring'::character varying::text, 'one_time'::character varying::text, 'visit_credit'::character varying::text, 'site_quantity'::character varying::text, 'flexible_custom'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_status_check" CHECK (status::text = ANY (ARRAY['draft'::character varying::text, 'active'::character varying::text, 'retired'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_version_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_version_check" CHECK (version >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_check" CHECK (full_day_hours >= half_day_hours); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_early_departure_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_early_departure_minutes_check" CHECK (early_departure_minutes >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_grace_late_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_grace_late_minutes_check" CHECK (grace_late_minutes >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_half_day_hours_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_half_day_hours_check" CHECK (half_day_hours > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_duration_minutes_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_duration_minutes_check" CHECK (duration_minutes > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_status_check" CHECK (status::text = ANY (ARRAY['reserved'::character varying, 'confirmed'::character varying, 'released'::character varying, 'expired'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_panel_count_checked_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_panel_count_checked_check" CHECK (panel_count_checked > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_solar_panel_positive' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "chk_solar_panel_positive" CHECK (panel_count > 0) NOT VALID; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_kw_load_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_kw_load_check" CHECK (kw_load IS NULL OR kw_load > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_panel_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_panel_count_check" CHECK (panel_count > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_check" CHECK (max_panels IS NULL OR max_panels >= min_panels); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_billing_amc_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_billing_amc_check" CHECK (min_billing_amc >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_billing_onetime_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_billing_onetime_check" CHECK (min_billing_onetime >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_panels_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_panels_check" CHECK (min_panels > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_per_panel_rate_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_per_panel_rate_check" CHECK (per_panel_rate >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_actual_panel_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_actual_panel_count_check" CHECK (actual_panel_count IS NULL OR actual_panel_count > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_approval_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_approval_status_check" CHECK (approval_status::text = ANY (ARRAY['not_required'::character varying::text, 'pending_approval'::character varying::text, 'approved'::character varying::text, 'rejected'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_estimate_method_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_estimate_method_check" CHECK (estimate_method::text = ANY (ARRAY['customer_declared'::character varying::text, 'capacity_formula'::character varying::text, 'site_survey'::character varying::text, 'historical'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_estimated_panel_count_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_estimated_panel_count_check" CHECK (estimated_panel_count IS NULL OR estimated_panel_count > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_final_serviced_quantity_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_final_serviced_quantity_check" CHECK (final_serviced_quantity IS NULL OR final_serviced_quantity >= 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_system_capacity_kw_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_system_capacity_kw_check" CHECK (system_capacity_kw IS NULL OR system_capacity_kw > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_staff_not_self_manager' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "chk_staff_not_self_manager" CHECK (reports_to_id IS NULL OR reports_to_id <> id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_staff_work_type' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "chk_staff_work_type" CHECK (work_type::text = ANY (ARRAY['dcc_only'::character varying::text, 'dcc_and_services'::character varying::text, 'services_only'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_employment_status_check" CHECK (employment_status::text = ANY (ARRAY['active'::character varying, 'inactive'::character varying, 'suspended'::character varying, 'terminated'::character varying, 'training'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_employment_type_check" CHECK (employment_type::text = ANY (ARRAY['full_time'::character varying, 'part_time'::character varying, 'contract'::character varying, 'trainee'::character varying, 'daily_wage'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_max_daily_jobs_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_max_daily_jobs_check" CHECK (max_daily_jobs IS NULL OR max_daily_jobs > 0); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_recovery_per_period_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_recovery_per_period_check" CHECK (recovery_per_period >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_remaining_balance_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_remaining_balance_check" CHECK (remaining_balance >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying, 'recovered'::character varying, 'cancelled'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_assign_target' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "chk_assign_target" CHECK (subscription_id IS NOT NULL AND job_id IS NULL OR subscription_id IS NULL AND job_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_radius_meters_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_radius_meters_check" CHECK (radius_meters > 0 AND radius_meters <= 10000); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkin_geofence_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkin_geofence_status_check" CHECK (checkin_geofence_status = ANY (ARRAY['inside'::text, 'outside'::text, 'not_configured'::text, 'location_unavailable'::text, 'location_inaccurate'::text, 'invalid_location'::text, 'config_conflict'::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_geofence_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_geofence_status_check" CHECK (checkout_geofence_status = ANY (ARRAY['inside'::text, 'outside'::text, 'not_configured'::text, 'location_unavailable'::text, 'location_inaccurate'::text, 'invalid_location'::text, 'config_conflict'::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_status_check" CHECK (status = ANY (ARRAY['present'::text, 'half_day'::text, 'absent'::text, 'on_leave'::text, 'weekly_off'::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_verification_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_verification_status_check" CHECK (verification_status::text = ANY (ARRAY['pending'::character varying, 'verified'::character varying, 'overridden'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_capability_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_capability_type_check" CHECK (capability_type::text = ANY (ARRAY['service'::character varying::text, 'addon'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_comp_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "chk_comp_dates" CHECK (effective_to IS NULL OR effective_to >= effective_from); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_base_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_base_amount_check" CHECK (base_amount >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_model_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_model_type_check" CHECK (model_type::text = ANY (ARRAY['fixed_monthly'::character varying, 'per_day'::character varying, 'per_cleaning'::character varying, 'per_job'::character varying, 'per_service'::character varying, 'hybrid_fixed_variable'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_overtime_hourly_rate_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_overtime_hourly_rate_check" CHECK (overtime_hourly_rate >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_per_unit_rate_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_per_unit_rate_check" CHECK (per_unit_rate >= 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_version_number_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_version_number_check" CHECK (version_number >= 1); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_staff_emp_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "chk_staff_emp_dates" CHECK (exit_date IS NULL OR exit_date >= joining_date); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_employment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_employment_type_check" CHECK (employment_type::text = ANY (ARRAY['full_time'::character varying, 'part_time'::character varying, 'contract'::character varying, 'trainee'::character varying, 'daily_wage'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_status_check" CHECK (status::text = ANY (ARRAY['active'::character varying, 'inactive'::character varying, 'suspended'::character varying, 'terminated'::character varying, 'training'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_doc_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_doc_type_check" CHECK (doc_type::text = ANY (ARRAY['aadhaar'::character varying, 'pan'::character varying, 'driving_license'::character varying, 'police_verification'::character varying, 'bank_passbook'::character varying, 'other'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_verification_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_verification_status_check" CHECK (verification_status::text = ANY (ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying, 'expired'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_acceptance_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_acceptance_status_check" CHECK (acceptance_status::text = ANY (ARRAY['assigned'::character varying, 'accepted'::character varying, 'declined'::character varying, 'reassigned'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_assignment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_assignment_type_check" CHECK (assignment_type::text = ANY (ARRAY['primary'::character varying, 'daily'::character varying, 'substitution'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_route_stop_target' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "chk_route_stop_target" CHECK (subscription_id IS NOT NULL AND job_id IS NULL OR subscription_id IS NULL AND job_id IS NOT NULL); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_weekly_off_dates' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "chk_weekly_off_dates" CHECK (effective_to IS NULL OR effective_to >= effective_from); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_role_scope_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_role_scope_check" CHECK (role_scope::text = ANY (ARRAY['city_manager'::character varying::text, 'finance_admin'::character varying::text, 'operations_admin'::character varying::text, 'auditor_readonly'::character varying::text])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_vehicles_reg_nonempty' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "chk_vehicles_reg_nonempty" CHECK (TRIM(BOTH FROM registration_no) <> ''::text) NOT VALID; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_assignment_type_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_assignment_type_check" CHECK (assignment_type::text = ANY (ARRAY['primary'::character varying, 'temp_cover'::character varying, 'reassigned'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_work_status_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_work_status_check" CHECK (work_status::text = ANY (ARRAY['unassigned'::character varying, 'assigned'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'customer_unavailable'::character varying, 'company_missed'::character varying, 'rescheduled'::character varying, 'cancelled'::character varying, 'failed'::character varying]::text[])); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_amount_check' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_amount_check" CHECK (amount > 0::numeric); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_frequency_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_frequency_id_fkey" FOREIGN KEY (frequency_id) REFERENCES service_frequencies(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notification_reads_notification_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notification_reads" ADD CONSTRAINT "admin_notification_reads_notification_id_fkey" FOREIGN KEY (notification_id) REFERENCES admin_notifications(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_admin_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_admin_id_fkey" FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_attendance_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_attendance_id_fkey" FOREIGN KEY (attendance_id) REFERENCES staff_attendance_logs(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_geofence_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_geofence_id_fkey" FOREIGN KEY (geofence_id) REFERENCES attendance_geofences(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_admin_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_admin_id_fkey" FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_preferred_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_preferred_staff_id_fkey" FOREIGN KEY (preferred_staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_assigned_dcc_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_assigned_dcc_staff_id_fkey" FOREIGN KEY (assigned_dcc_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_purchase_snapshot_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_purchase_snapshot_id_fkey" FOREIGN KEY (purchase_snapshot_id) REFERENCES purchase_snapshots(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_bookings_location_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "fk_bookings_location_customer" FOREIGN KEY (location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_bookings_solar_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "fk_bookings_solar_customer" FOREIGN KEY (solar_id, customer_id) REFERENCES solar_installations(id, customer_id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_bookings_vehicle_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "fk_bookings_vehicle_customer" FOREIGN KEY (vehicle_id, customer_id) REFERENCES vehicles(id, customer_id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_previous_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_previous_staff_id_fkey" FOREIGN KEY (previous_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_assigned_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_parent_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_parent_contract_id_fkey" FOREIGN KEY (parent_contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_purchase_snapshot_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_purchase_snapshot_id_fkey" FOREIGN KEY (purchase_snapshot_id) REFERENCES purchase_snapshots(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_renewed_to_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_renewed_to_contract_id_fkey" FOREIGN KEY (renewed_to_contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_service_category_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_service_category_id_fkey" FOREIGN KEY (service_category_id) REFERENCES service_categories(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_cust_pkg_loc_cust' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "fk_cust_pkg_loc_cust" FOREIGN KEY (location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_cust_pkg_veh_cust' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "fk_cust_pkg_veh_cust" FOREIGN KEY (vehicle_id, customer_id) REFERENCES vehicles(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_merged_into_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_merged_into_customer_id_fkey" FOREIGN KEY (merged_into_customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_actual_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_actual_staff_id_fkey" FOREIGN KEY (actual_staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_assigned_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_route_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_route_id_fkey" FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_route_stop_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_route_stop_id_fkey" FOREIGN KEY (route_stop_id) REFERENCES route_stops(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_purchase_snapshot_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_purchase_snapshot_id_fkey" FOREIGN KEY (purchase_snapshot_id) REFERENCES purchase_snapshots(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_entitlement_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_entitlement_account_id_fkey" FOREIGN KEY (entitlement_account_id) REFERENCES entitlement_accounts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_consumable_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_consumable_id_fkey" FOREIGN KEY (consumable_id) REFERENCES booking_consumables(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_service_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_service_job_id_fkey" FOREIGN KEY (service_job_id) REFERENCES service_jobs(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_slot_reservation_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_slot_reservation_id_fkey" FOREIGN KEY (slot_reservation_id) REFERENCES slot_reservations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_tag_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_tag_id_fkey" FOREIGN KEY (tag_id) REFERENCES marketing_tags(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_parent_entry_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_parent_entry_id_fkey" FOREIGN KEY (parent_entry_id) REFERENCES financial_ledger_entries(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_membership_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES hybrid_memberships(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_component_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_component_id_fkey" FOREIGN KEY (component_id) REFERENCES hybrid_membership_components(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_membership_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES hybrid_memberships(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_renewal_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_renewal_id_fkey" FOREIGN KEY (renewal_id) REFERENCES hybrid_membership_renewals(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_membership_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_membership_id_fkey" FOREIGN KEY (membership_id) REFERENCES hybrid_memberships(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_package_id_fkey" FOREIGN KEY (package_id) REFERENCES hybrid_packages(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_invoice_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_parent_invoice_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_parent_invoice_id_fkey" FOREIGN KEY (parent_invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_converted_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_converted_customer_id_fkey" FOREIGN KEY (converted_customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_leave_type_code_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_leave_type_code_fkey" FOREIGN KEY (leave_type_code) REFERENCES leave_types(code) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_canonical_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_canonical_package_id_fkey" FOREIGN KEY (canonical_package_id) REFERENCES packages(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_canonical_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_canonical_service_id_fkey" FOREIGN KEY (canonical_service_id) REFERENCES services(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_frequency_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_frequency_id_fkey" FOREIGN KEY (frequency_id) REFERENCES service_frequencies(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_frequency_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_frequency_id_fkey" FOREIGN KEY (frequency_id) REFERENCES service_frequencies(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_vehicle_segment_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_vehicle_segment_fkey" FOREIGN KEY (vehicle_segment) REFERENCES vehicle_segments(code) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_package_id_fkey" FOREIGN KEY (package_id) REFERENCES customer_packages(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_service_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_service_job_id_fkey" FOREIGN KEY (service_job_id) REFERENCES service_jobs(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_main_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_main_service_id_fkey" FOREIGN KEY (main_service_id) REFERENCES services(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_vehicle_segment_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_vehicle_segment_fkey" FOREIGN KEY (vehicle_segment) REFERENCES vehicle_segments(code) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_payment_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_effective_receiving_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_effective_receiving_account_id_fkey" FOREIGN KEY (effective_receiving_account_id) REFERENCES receiving_accounts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_payment_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_payment_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_collected_by_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_collected_by_staff_id_fkey" FOREIGN KEY (collected_by_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_receiving_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_receiving_account_id_fkey" FOREIGN KEY (receiving_account_id) REFERENCES receiving_accounts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_payroll_run_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_payroll_run_id_fkey" FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_compensation_config_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_compensation_config_id_fkey" FOREIGN KEY (compensation_config_id) REFERENCES staff_compensation_configs(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_payroll_run_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_payroll_run_id_fkey" FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ps_location_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "fk_ps_location_customer" FOREIGN KEY (location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ps_vehicle_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "fk_ps_vehicle_customer" FOREIGN KEY (vehicle_id, customer_id) REFERENCES vehicles(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_package_id_fkey" FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_package_version_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_package_version_id_fkey" FOREIGN KEY (package_version_id) REFERENCES package_versions(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_credit_note_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_credit_note_id_fkey" FOREIGN KEY (credit_note_id) REFERENCES invoices(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_payment_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_route_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_route_id_fkey" FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_subscription_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_subscription_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_subscription_vehicle_id_fkey" FOREIGN KEY (subscription_vehicle_id) REFERENCES subscription_vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_cover_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_cover_staff_id_fkey" FOREIGN KEY (cover_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_original_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_original_staff_id_fkey" FOREIGN KEY (original_staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_route_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_route_id_fkey" FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_assigned_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_ledger_entry_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES financial_ledger_entries(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payout_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payout_account_id_fkey" FOREIGN KEY (payout_account_id) REFERENCES receiving_accounts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payroll_run_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payroll_run_id_fkey" FOREIGN KEY (payroll_run_id) REFERENCES payroll_runs(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_entitlement_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_entitlement_account_id_fkey" FOREIGN KEY (entitlement_account_id) REFERENCES entitlement_accounts(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_assigned_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_consumable_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_consumable_id_fkey" FOREIGN KEY (consumable_id) REFERENCES booking_consumables(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_entitlement_account_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_entitlement_account_id_fkey" FOREIGN KEY (entitlement_account_id) REFERENCES entitlement_accounts(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_location_id_fkey" FOREIGN KEY (location_id) REFERENCES service_locations(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_package_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_package_id_fkey" FOREIGN KEY (package_id) REFERENCES customer_packages(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_purchase_snapshot_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_purchase_snapshot_id_fkey" FOREIGN KEY (purchase_snapshot_id) REFERENCES purchase_snapshots(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_service_category_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_service_category_id_fkey" FOREIGN KEY (service_category_id) REFERENCES service_categories(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_slot_reservation_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_slot_reservation_id_fkey" FOREIGN KEY (slot_reservation_id) REFERENCES slot_reservations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_subscription_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_vehicle_id_fkey" FOREIGN KEY (vehicle_id) REFERENCES vehicles(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_service_category_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_service_category_id_fkey" FOREIGN KEY (service_category_id) REFERENCES service_categories(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_technician_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_technician_id_fkey" FOREIGN KEY (technician_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_work_occurrence_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_work_occurrence_id_fkey" FOREIGN KEY (work_occurrence_id) REFERENCES work_occurrences(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_solar_location_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "fk_solar_location_customer" FOREIGN KEY (location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_verified_by_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_verified_by_staff_id_fkey" FOREIGN KEY (verified_by_staff_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_staff_designation' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "fk_staff_designation" FOREIGN KEY (designation_id) REFERENCES staff_designations(id) ON UPDATE CASCADE ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_staff_reports_to' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "fk_staff_reports_to" FOREIGN KEY (reports_to_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_staff_type_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_staff_type_id_fkey" FOREIGN KEY (staff_type_id) REFERENCES staff_types(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_subscription_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkin_geofence_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkin_geofence_id_fkey" FOREIGN KEY (checkin_geofence_id) REFERENCES attendance_geofences(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkin_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkin_location_id_fkey" FOREIGN KEY (checkin_location_id) REFERENCES staff_attendance_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_geofence_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_geofence_id_fkey" FOREIGN KEY (checkout_geofence_id) REFERENCES attendance_geofences(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_location_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_location_id_fkey" FOREIGN KEY (checkout_location_id) REFERENCES staff_attendance_locations(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_shift_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_shift_id_fkey" FOREIGN KEY (shift_id) REFERENCES shift_definitions(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_designation_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_designation_id_fkey" FOREIGN KEY (designation_id) REFERENCES designations(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_supervisor_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_supervisor_id_fkey" FOREIGN KEY (supervisor_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_shift_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_shift_id_fkey" FOREIGN KEY (shift_id) REFERENCES shift_definitions(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_substituting_for_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_substituting_for_staff_id_fkey" FOREIGN KEY (substituting_for_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_supervisor_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_supervisor_id_fkey" FOREIGN KEY (supervisor_id) REFERENCES staff(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_subscription_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_subscription_id_fkey" FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_subscription_vehicle_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_subscription_vehicle_id_fkey" FOREIGN KEY (subscription_vehicle_id) REFERENCES subscription_vehicles(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_service_category_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_service_category_id_fkey" FOREIGN KEY (service_category_id) REFERENCES service_categories(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_matched_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_matched_customer_id_fkey" FOREIGN KEY (matched_customer_id) REFERENCES customers(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_job_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_job_id_fkey" FOREIGN KEY (job_id) REFERENCES service_jobs(id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_addon_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_addon_id_fkey" FOREIGN KEY (addon_id) REFERENCES addons(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_staff_type_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_staff_type_id_fkey" FOREIGN KEY (staff_type_id) REFERENCES staff_types(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_service_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_service_id_fkey" FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_staff_type_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_staff_type_id_fkey" FOREIGN KEY (staff_type_id) REFERENCES staff_types(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_shift_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_shift_id_fkey" FOREIGN KEY (shift_id) REFERENCES shift_definitions(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sub_veh_loc_cust' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "fk_sub_veh_loc_cust" FOREIGN KEY (location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sub_veh_sub_cust' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "fk_sub_veh_sub_cust" FOREIGN KEY (subscription_id, customer_id) REFERENCES subscriptions(id, customer_id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sub_veh_veh_cust' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "fk_sub_veh_veh_cust" FOREIGN KEY (vehicle_id, customer_id) REFERENCES vehicles(id, customer_id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_hybrid_membership_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_hybrid_membership_id_fkey" FOREIGN KEY (hybrid_membership_id) REFERENCES hybrid_memberships(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_service_category_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_service_category_id_fkey" FOREIGN KEY (service_category_id) REFERENCES service_categories(id); END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_admin_user_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_admin_user_id_fkey" FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_admin_user_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_admin_user_id_fkey" FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_admin_user_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_admin_user_id_fkey" FOREIGN KEY (admin_user_id) REFERENCES admin_users(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_veh_location_same_customer' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "fk_veh_location_same_customer" FOREIGN KEY (default_location_id, customer_id) REFERENCES service_locations(id, customer_id) ON DELETE SET NULL; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_staff_id_fkey" FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_work_occurrence_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_work_occurrence_id_fkey" FOREIGN KEY (work_occurrence_id) REFERENCES work_occurrences(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_assigned_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_assigned_staff_id_fkey" FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_booking_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_booking_id_fkey" FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_contract_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_contract_id_fkey" FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_zone_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_zone_id_fkey" FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_original_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_original_staff_id_fkey" FOREIGN KEY (original_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_substitute_staff_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_substitute_staff_id_fkey" FOREIGN KEY (substitute_staff_id) REFERENCES staff(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_business_unit_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_business_unit_id_fkey" FOREIGN KEY (business_unit_id) REFERENCES business_units(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_customer_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_invoice_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_invoice_id_fkey" FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_ledger_entry_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_ledger_entry_id_fkey" FOREIGN KEY (ledger_entry_id) REFERENCES financial_ledger_entries(id) ON DELETE RESTRICT; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_city_id_fkey' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_applied_at_not_null' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_applied_at_not_null" NOT NULL applied_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_applied_by_not_null' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_applied_by_not_null" NOT NULL applied_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_checksum_not_null' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_checksum_not_null" NOT NULL checksum; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_name_not_null' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schema_migrations_version_not_null' AND connamespace = 'meta'::regnamespace) THEN ALTER TABLE meta."schema_migrations" ADD CONSTRAINT "schema_migrations_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_service_applicability_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_service_applicability" ADD CONSTRAINT "addon_service_applicability_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_all_cities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_all_cities_not_null" NOT NULL all_cities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_applicable_package_codes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_applicable_package_codes_not_null" NOT NULL applicable_package_codes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_applicable_service_codes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_applicable_service_codes_not_null" NOT NULL applicable_service_codes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_city_ids_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_city_ids_not_null" NOT NULL city_ids; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_max_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_max_qty_not_null" NOT NULL max_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_min_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_min_qty_not_null" NOT NULL min_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_pricing_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_pricing_json_not_null" NOT NULL pricing_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addon_versions_version_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addon_versions" ADD CONSTRAINT "addon_versions_version_number_not_null" NOT NULL version_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_checklist_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_checklist_requirements_not_null" NOT NULL checklist_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_city_zone_applicability_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_city_zone_applicability_not_null" NOT NULL city_zone_applicability; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_default_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_default_quantity_not_null" NOT NULL default_quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_execution_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_execution_mode_not_null" NOT NULL execution_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_expected_duration_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_expected_duration_minutes_not_null" NOT NULL expected_duration_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_is_optional_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_is_optional_not_null" NOT NULL is_optional; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_price_not_null" NOT NULL price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_pricing_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_pricing_config_not_null" NOT NULL pricing_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_proof_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_proof_requirements_not_null" NOT NULL proof_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addons_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."addons" ADD CONSTRAINT "addons_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notification_reads_notification_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notification_reads" ADD CONSTRAINT "admin_notification_reads_notification_id_not_null" NOT NULL notification_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notification_reads_read_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notification_reads" ADD CONSTRAINT "admin_notification_reads_read_at_not_null" NOT NULL read_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notification_reads_recipient_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notification_reads" ADD CONSTRAINT "admin_notification_reads_recipient_key_not_null" NOT NULL recipient_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_category_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_category_not_null" NOT NULL category; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_is_read_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_is_read_not_null" NOT NULL is_read; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_message_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_message_not_null" NOT NULL message; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_metadata_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_metadata_not_null" NOT NULL metadata; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_read_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_read_by_not_null" NOT NULL read_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_severity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_severity_not_null" NOT NULL severity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_target_roles_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_target_roles_not_null" NOT NULL target_roles; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_title_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_title_not_null" NOT NULL title; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_notifications_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_notifications" ADD CONSTRAINT "admin_notifications_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_config_config_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_config" ADD CONSTRAINT "admin_push_config_config_key_not_null" NOT NULL config_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_config_config_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_config" ADD CONSTRAINT "admin_push_config_config_value_not_null" NOT NULL config_value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_auth_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_auth_not_null" NOT NULL auth; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_endpoint_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_endpoint_not_null" NOT NULL endpoint; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_push_subscriptions_p256dh_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_push_subscriptions" ADD CONSTRAINT "admin_push_subscriptions_p256dh_not_null" NOT NULL p256dh; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_security_events_summary_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_security_events" ADD CONSTRAINT "admin_security_events_summary_not_null" NOT NULL summary; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_browser_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_browser_not_null" NOT NULL browser; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_device_label_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_device_label_not_null" NOT NULL device_label; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_first_registered_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_first_registered_at_not_null" NOT NULL first_registered_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_last_used_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_last_used_at_not_null" NOT NULL last_used_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_os_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_os_not_null" NOT NULL os; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_token_hash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_token_hash_not_null" NOT NULL token_hash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_trusted_devices_trust_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_trusted_devices" ADD CONSTRAINT "admin_trusted_devices_trust_expires_at_not_null" NOT NULL trust_expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_password_hash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_password_hash_not_null" NOT NULL password_hash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_role_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_role_not_null" NOT NULL role; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_users_username_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."admin_users" ADD CONSTRAINT "admin_users_username_not_null" NOT NULL username; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_settings_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."app_settings" ADD CONSTRAINT "app_settings_key_not_null" NOT NULL key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_settings_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."app_settings" ADD CONSTRAINT "app_settings_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_settings_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."app_settings" ADD CONSTRAINT "app_settings_value_not_null" NOT NULL value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_action_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_action_not_null" NOT NULL action; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_attendance_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_attendance_date_not_null" NOT NULL attendance_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_audit_events_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_audit_events" ADD CONSTRAINT "attendance_audit_events_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_attendance_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_attendance_date_not_null" NOT NULL attendance_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_correction_requests_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_correction_requests" ADD CONSTRAINT "attendance_correction_requests_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_action_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_action_not_null" NOT NULL action; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_after_state_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_after_state_not_null" NOT NULL after_state; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_geofence_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_geofence_id_not_null" NOT NULL geofence_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_audit_events_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofence_audit_events" ADD CONSTRAINT "attendance_geofence_audit_events_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_applies_to_checkin_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_applies_to_checkin_not_null" NOT NULL applies_to_checkin; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_applies_to_checkout_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_applies_to_checkout_not_null" NOT NULL applies_to_checkout; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_effective_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_effective_from_not_null" NOT NULL effective_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_latitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_latitude_not_null" NOT NULL latitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_longitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_longitude_not_null" NOT NULL longitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_max_accuracy_meters_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_max_accuracy_meters_not_null" NOT NULL max_accuracy_meters; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_radius_meters_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_radius_meters_not_null" NOT NULL radius_meters; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_updated_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_updated_by_not_null" NOT NULL updated_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofences_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."attendance_geofences" ADD CONSTRAINT "attendance_geofences_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_action_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_action_not_null" NOT NULL action; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_changed_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_changed_by_not_null" NOT NULL changed_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_entity_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_entity_id_not_null" NOT NULL entity_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_entity_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_entity_type_not_null" NOT NULL entity_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."audit_logs" ADD CONSTRAINT "audit_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_attempt_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_attempt_count_not_null" NOT NULL attempt_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_bucket_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_bucket_key_not_null" NOT NULL bucket_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_bucket_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_bucket_type_not_null" NOT NULL bucket_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_expires_at_not_null" NOT NULL expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_first_fail_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_first_fail_at_not_null" NOT NULL first_fail_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_recently_locked_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_recently_locked_not_null" NOT NULL recently_locked; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_rate_limits_window_start_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_rate_limits" ADD CONSTRAINT "auth_rate_limits_window_start_not_null" NOT NULL window_start; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_expires_at_not_null" NOT NULL expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_last_activity_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_last_activity_at_not_null" NOT NULL last_activity_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_token_hash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_token_hash_not_null" NOT NULL token_hash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'auth_sessions_user_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."auth_sessions" ADD CONSTRAINT "auth_sessions_user_type_not_null" NOT NULL user_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_addons_unit_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_addons" ADD CONSTRAINT "booking_addons_unit_price_not_null" NOT NULL unit_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_cadence_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_cadence_mode_not_null" NOT NULL cadence_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_consumed_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_consumed_qty_not_null" NOT NULL consumed_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_reserved_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_reserved_qty_not_null" NOT NULL reserved_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_service_category_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_service_category_not_null" NOT NULL service_category; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_total_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_total_qty_not_null" NOT NULL total_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_consumables_valid_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."booking_consumables" ADD CONSTRAINT "booking_consumables_valid_from_not_null" NOT NULL valid_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_asset_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_asset_type_not_null" NOT NULL asset_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_due_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_due_amount_not_null" NOT NULL due_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_historical_classification_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_historical_classification_not_null" NOT NULL historical_classification; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_location_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_location_id_not_null" NOT NULL location_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_paid_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_paid_amount_not_null" NOT NULL paid_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_payment_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_payment_status_not_null" NOT NULL payment_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_remaining_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_remaining_count_not_null" NOT NULL remaining_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_total_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_total_amount_not_null" NOT NULL total_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_total_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_total_count_not_null" NOT NULL total_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."bookings" ADD CONSTRAINT "bookings_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_city_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_city_not_null" NOT NULL city; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_legal_entity_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_legal_entity_name_not_null" NOT NULL legal_entity_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_receipt_prefix_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_receipt_prefix_not_null" NOT NULL receipt_prefix; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_state_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_state_code_not_null" NOT NULL state_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_state_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_state_name_not_null" NOT NULL state_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_units_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."business_units" ADD CONSTRAINT "business_units_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_original_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_original_date_not_null" NOT NULL original_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'carry_forward_obligations_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."carry_forward_obligations" ADD CONSTRAINT "carry_forward_obligations_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_state_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_state_code_not_null" NOT NULL state_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_state_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_state_name_not_null" NOT NULL state_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_timezone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_timezone_not_null" NOT NULL timezone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cities_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."cities" ADD CONSTRAINT "cities_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_after_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_after_snapshot_not_null" NOT NULL after_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_amended_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_amended_at_not_null" NOT NULL amended_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_amendment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_amendment_type_not_null" NOT NULL amendment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_before_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_before_snapshot_not_null" NOT NULL before_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_contract_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_contract_id_not_null" NOT NULL contract_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_amendments_price_delta_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_amendments" ADD CONSTRAINT "contract_amendments_price_delta_not_null" NOT NULL price_delta; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_contract_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_contract_id_not_null" NOT NULL contract_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_events_metadata_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_events" ADD CONSTRAINT "contract_events_metadata_not_null" NOT NULL metadata; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_assigned_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_assigned_at_not_null" NOT NULL assigned_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_assignment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_assignment_type_not_null" NOT NULL assignment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_contract_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_contract_id_not_null" NOT NULL contract_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_effective_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_effective_from_not_null" NOT NULL effective_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contract_staff_assignments_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contract_staff_assignments" ADD CONSTRAINT "contract_staff_assignments_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_asset_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_asset_type_not_null" NOT NULL asset_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_billing_frequency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_billing_frequency_not_null" NOT NULL billing_frequency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_cancellation_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_cancellation_policy_not_null" NOT NULL cancellation_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_commercial_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_commercial_snapshot_not_null" NOT NULL commercial_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_contract_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_contract_number_not_null" NOT NULL contract_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_contract_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_contract_type_not_null" NOT NULL contract_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_end_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_end_date_not_null" NOT NULL end_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_renewal_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_renewal_policy_not_null" NOT NULL renewal_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_service_frequency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_service_frequency_not_null" NOT NULL service_frequency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_validity_rules_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_validity_rules_not_null" NOT NULL validity_rules; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_version_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."contracts" ADD CONSTRAINT "contracts_version_number_not_null" NOT NULL version_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_expiry_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_expiry_date_not_null" NOT NULL expiry_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_package_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_package_code_not_null" NOT NULL package_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_package_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_package_name_not_null" NOT NULL package_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_payment_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_payment_status_not_null" NOT NULL payment_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_purchase_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_purchase_date_not_null" NOT NULL purchase_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_redeemed_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_redeemed_quantity_not_null" NOT NULL redeemed_quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_remaining_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_remaining_quantity_not_null" NOT NULL remaining_quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_service_category_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_service_category_id_not_null" NOT NULL service_category_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_total_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_total_price_not_null" NOT NULL total_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_total_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_total_quantity_not_null" NOT NULL total_quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_unit_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_unit_price_not_null" NOT NULL unit_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_packages_validity_months_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customer_packages" ADD CONSTRAINT "customer_packages_validity_months_not_null" NOT NULL validity_months; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_customer_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_customer_code_not_null" NOT NULL customer_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_is_lead_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_is_lead_not_null" NOT NULL is_lead; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_lead_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_lead_status_not_null" NOT NULL lead_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."customers" ADD CONSTRAINT "customers_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_assigned_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_assigned_staff_id_not_null" NOT NULL assigned_staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_frequency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_frequency_not_null" NOT NULL frequency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_job_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_job_date_not_null" NOT NULL job_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_location_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_location_id_not_null" NOT NULL location_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dcc_daily_jobs_vehicle_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."dcc_daily_jobs" ADD CONSTRAINT "dcc_daily_jobs_vehicle_id_not_null" NOT NULL vehicle_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_role_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_role_key_not_null" NOT NULL role_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."designations" ADD CONSTRAINT "designations_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_doc_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_doc_type_not_null" NOT NULL doc_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_financial_year_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_financial_year_not_null" NOT NULL financial_year; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_last_seq_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_last_seq_not_null" NOT NULL last_seq; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_sequences_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."document_sequences" ADD CONSTRAINT "document_sequences_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_aggregate_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_aggregate_id_not_null" NOT NULL aggregate_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_aggregate_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_aggregate_type_not_null" NOT NULL aggregate_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_next_retry_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_next_retry_at_not_null" NOT NULL next_retry_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_payload_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_payload_not_null" NOT NULL payload; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_retry_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_retry_count_not_null" NOT NULL retry_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'domain_outbox_events_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."domain_outbox_events" ADD CONSTRAINT "domain_outbox_events_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_adjusted_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_adjusted_qty_not_null" NOT NULL adjusted_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_consumed_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_consumed_qty_not_null" NOT NULL consumed_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_entitlement_kind_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_entitlement_kind_not_null" NOT NULL entitlement_kind; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_expired_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_expired_qty_not_null" NOT NULL expired_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_purchase_snapshot_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_purchase_snapshot_id_not_null" NOT NULL purchase_snapshot_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_purchased_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_purchased_qty_not_null" NOT NULL purchased_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_refunded_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_refunded_qty_not_null" NOT NULL refunded_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_remaining_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_remaining_qty_not_null" NOT NULL remaining_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_reserved_qty_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_reserved_qty_not_null" NOT NULL reserved_qty; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_accounts_valid_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_accounts" ADD CONSTRAINT "entitlement_accounts_valid_from_not_null" NOT NULL valid_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_balance_after_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_balance_after_not_null" NOT NULL balance_after; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_entitlement_account_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_entitlement_account_id_not_null" NOT NULL entitlement_account_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_ledger_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_ledger" ADD CONSTRAINT "entitlement_ledger_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_consumable_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_consumable_id_not_null" NOT NULL consumable_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entitlement_visit_events_metadata_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entitlement_visit_events" ADD CONSTRAINT "entitlement_visit_events_metadata_not_null" NOT NULL metadata; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_entity_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_entity_id_not_null" NOT NULL entity_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_entity_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_entity_type_not_null" NOT NULL entity_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_sort_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_sort_order_not_null" NOT NULL sort_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_marketing_tags_tag_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."entity_marketing_tags" ADD CONSTRAINT "entity_marketing_tags_tag_id_not_null" NOT NULL tag_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_currency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_currency_not_null" NOT NULL currency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_direction_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_direction_not_null" NOT NULL direction; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_effective_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_effective_date_not_null" NOT NULL effective_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_entry_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_entry_type_not_null" NOT NULL entry_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_metadata_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_metadata_not_null" NOT NULL metadata; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_recorded_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_recorded_at_not_null" NOT NULL recorded_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_source_document_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_source_document_id_not_null" NOT NULL source_document_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_source_document_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_source_document_type_not_null" NOT NULL source_document_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financial_ledger_entries_transaction_ref_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."financial_ledger_entries" ADD CONSTRAINT "financial_ledger_entries_transaction_ref_not_null" NOT NULL transaction_ref; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_rounding_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_rounding_mode_not_null" NOT NULL rounding_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_tax_enabled_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_tax_enabled_not_null" NOT NULL tax_enabled; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_tax_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_tax_mode_not_null" NOT NULL tax_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gst_tax_policies_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."gst_tax_policies" ADD CONSTRAINT "gst_tax_policies_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_blackout_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_blackout_date_not_null" NOT NULL blackout_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'holiday_blackouts_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."holiday_blackouts" ADD CONSTRAINT "holiday_blackouts_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_contact_email_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_contact_email_not_null" NOT NULL contact_email; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_contact_phone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_contact_phone_not_null" NOT NULL contact_phone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_coupons_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_coupons_json_not_null" NOT NULL coupons_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_google_maps_url_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_google_maps_url_not_null" NOT NULL google_maps_url; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_gst_percent_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_gst_percent_not_null" NOT NULL gst_percent; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_offers_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_offers_json_not_null" NOT NULL offers_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_office_address_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_office_address_not_null" NOT NULL office_address; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_rates_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_rates_json_not_null" NOT NULL rates_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'homepage_settings_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."homepage_settings" ADD CONSTRAINT "homepage_settings_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_attempts_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_attempts_not_null" NOT NULL attempts; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_component_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_component_config_not_null" NOT NULL component_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_component_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_component_key_not_null" NOT NULL component_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_engine_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_engine_not_null" NOT NULL engine; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_membership_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_membership_id_not_null" NOT NULL membership_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_components_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_components" ADD CONSTRAINT "hybrid_membership_components_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_details_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_details_not_null" NOT NULL details; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_events_membership_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_events" ADD CONSTRAINT "hybrid_membership_events_membership_id_not_null" NOT NULL membership_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_attempts_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_attempts_not_null" NOT NULL attempts; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_component_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_component_key_not_null" NOT NULL component_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_engine_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_engine_not_null" NOT NULL engine; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_renewal_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_renewal_id_not_null" NOT NULL renewal_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewal_components_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewal_components" ADD CONSTRAINT "hybrid_membership_renewal_components_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_attempt_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_attempt_count_not_null" NOT NULL attempt_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_currency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_currency_not_null" NOT NULL currency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_idempotency_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_idempotency_key_not_null" NOT NULL idempotency_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_initiated_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_initiated_by_not_null" NOT NULL initiated_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_membership_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_membership_id_not_null" NOT NULL membership_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_package_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_package_snapshot_not_null" NOT NULL package_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_period_end_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_period_end_not_null" NOT NULL period_end; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_period_start_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_period_start_not_null" NOT NULL period_start; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_membership_renewals_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_membership_renewals" ADD CONSTRAINT "hybrid_membership_renewals_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_currency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_currency_not_null" NOT NULL currency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_idempotency_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_idempotency_key_not_null" NOT NULL idempotency_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_package_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_package_snapshot_not_null" NOT NULL package_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_package_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_package_version_not_null" NOT NULL package_version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_price_not_null" NOT NULL price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_renews_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_renews_at_not_null" NOT NULL renews_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_starts_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_starts_at_not_null" NOT NULL starts_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_memberships_vehicle_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_memberships" ADD CONSTRAINT "hybrid_memberships_vehicle_id_not_null" NOT NULL vehicle_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_activation_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_activation_policy_not_null" NOT NULL activation_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_billing_cycle_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_billing_cycle_not_null" NOT NULL billing_cycle; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_cancellation_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_cancellation_policy_not_null" NOT NULL cancellation_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_city_zone_eligibility_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_city_zone_eligibility_not_null" NOT NULL city_zone_eligibility; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_credit_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_credit_policy_not_null" NOT NULL credit_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_currency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_currency_not_null" NOT NULL currency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_dcc_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_dcc_config_not_null" NOT NULL dcc_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_package_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_package_code_not_null" NOT NULL package_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_price_not_null" NOT NULL price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_renewal_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_renewal_policy_not_null" NOT NULL renewal_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_see_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_see_config_not_null" NOT NULL see_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_validity_unit_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_validity_unit_not_null" NOT NULL validity_unit; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_validity_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_validity_value_not_null" NOT NULL validity_value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_vehicle_segments_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_vehicle_segments_not_null" NOT NULL vehicle_segments; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hybrid_packages_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."hybrid_packages" ADD CONSTRAINT "hybrid_packages_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_expires_at_not_null" NOT NULL expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_idempotency_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_idempotency_key_not_null" NOT NULL idempotency_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_request_hash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_request_hash_not_null" NOT NULL request_hash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_scope_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_scope_not_null" NOT NULL scope; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'idempotency_keys_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."idempotency_keys" ADD CONSTRAINT "idempotency_keys_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_cgst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_cgst_amount_not_null" NOT NULL cgst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_description_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_description_not_null" NOT NULL description; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_discount_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_discount_amount_not_null" NOT NULL discount_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_igst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_igst_amount_not_null" NOT NULL igst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_invoice_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_not_null" NOT NULL invoice_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_line_total_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_line_total_not_null" NOT NULL line_total; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_sgst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_sgst_amount_not_null" NOT NULL sgst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_tax_rate_pct_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_tax_rate_pct_not_null" NOT NULL tax_rate_pct; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_taxable_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_taxable_value_not_null" NOT NULL taxable_value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_unit_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoice_lines" ADD CONSTRAINT "invoice_lines_unit_price_not_null" NOT NULL unit_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_allocated_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_allocated_amount_not_null" NOT NULL allocated_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_billing_trigger_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_billing_trigger_not_null" NOT NULL billing_trigger; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_cgst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_cgst_amount_not_null" NOT NULL cgst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_credited_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_credited_amount_not_null" NOT NULL credited_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_discount_amount_not_null" NOT NULL discount_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_doc_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_doc_type_not_null" NOT NULL doc_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_due_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_due_date_not_null" NOT NULL due_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_financial_year_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_financial_year_not_null" NOT NULL financial_year; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_igst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_igst_amount_not_null" NOT NULL igst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_immutable_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_immutable_snapshot_not_null" NOT NULL immutable_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_invoice_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_invoice_number_not_null" NOT NULL invoice_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_issue_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_issue_date_not_null" NOT NULL issue_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_outstanding_balance_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_outstanding_balance_not_null" NOT NULL outstanding_balance; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_round_off_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_round_off_amount_not_null" NOT NULL round_off_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_sgst_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_sgst_amount_not_null" NOT NULL sgst_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_subtotal_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_subtotal_not_null" NOT NULL subtotal; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_taxable_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_taxable_value_not_null" NOT NULL taxable_value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_total_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_total_amount_not_null" NOT NULL total_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_written_off_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."invoices" ADD CONSTRAINT "invoices_written_off_amount_not_null" NOT NULL written_off_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_mobile_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_mobile_not_null" NOT NULL mobile; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_applications" ADD CONSTRAINT "job_applications_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_job_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_job_name_not_null" NOT NULL job_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_records_processed_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_records_processed_not_null" NOT NULL records_processed; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_started_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_started_at_not_null" NOT NULL started_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_execution_logs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."job_execution_logs" ADD CONSTRAINT "job_execution_logs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_lead_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_lead_code_not_null" NOT NULL lead_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_lead_stage_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_lead_stage_not_null" NOT NULL lead_stage; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leads" ADD CONSTRAINT "leads_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_days_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_days_count_not_null" NOT NULL days_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_end_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_end_date_not_null" NOT NULL end_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_leave_type_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_leave_type_code_not_null" NOT NULL leave_type_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_requests" ADD CONSTRAINT "leave_requests_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_types" ADD CONSTRAINT "leave_types_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_types" ADD CONSTRAINT "leave_types_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_is_paid_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_types" ADD CONSTRAINT "leave_types_is_paid_not_null" NOT NULL is_paid; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."leave_types" ADD CONSTRAINT "leave_types_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_legacy_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_legacy_key_not_null" NOT NULL legacy_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_legacy_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_legacy_type_not_null" NOT NULL legacy_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'legacy_service_mapping_migrated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."legacy_service_mapping" ADD CONSTRAINT "legacy_service_mapping_migrated_at_not_null" NOT NULL migrated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_display_color_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_display_color_not_null" NOT NULL display_color; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_display_priority_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_display_priority_not_null" NOT NULL display_priority; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_entity_applicability_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_entity_applicability_not_null" NOT NULL entity_applicability; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_label_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_label_not_null" NOT NULL label; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'marketing_tags_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."marketing_tags" ADD CONSTRAINT "marketing_tags_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_entity_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_entity_id_not_null" NOT NULL entity_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_entity_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_entity_type_not_null" NOT NULL entity_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_media_slot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_media_slot_not_null" NOT NULL media_slot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_sort_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_sort_order_not_null" NOT NULL sort_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_storage_url_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_storage_url_not_null" NOT NULL storage_url; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_uploaded_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_uploaded_by_not_null" NOT NULL uploaded_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'media_assets_visibility_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_visibility_not_null" NOT NULL visibility; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_calendar_audit_logs_action_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_calendar_audit_logs" ADD CONSTRAINT "operating_calendar_audit_logs_action_not_null" NOT NULL action; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_calendar_audit_logs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_calendar_audit_logs" ADD CONSTRAINT "operating_calendar_audit_logs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_calendar_audit_logs_entity_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_calendar_audit_logs" ADD CONSTRAINT "operating_calendar_audit_logs_entity_type_not_null" NOT NULL entity_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_calendar_audit_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_calendar_audit_logs" ADD CONSTRAINT "operating_calendar_audit_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_close_time_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_close_time_not_null" NOT NULL close_time; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_hourly_capacity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_hourly_capacity_not_null" NOT NULL hourly_capacity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_open_time_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_open_time_not_null" NOT NULL open_time; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_slot_step_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_slot_step_minutes_not_null" NOT NULL slot_step_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_timezone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_timezone_not_null" NOT NULL timezone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_weekly_off_days_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_weekly_off_days_not_null" NOT NULL weekly_off_days; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_weekly_windows_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_weekly_windows_json_not_null" NOT NULL weekly_windows_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operating_hours_working_days_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operating_hours" ADD CONSTRAINT "operating_hours_working_days_not_null" NOT NULL working_days; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_closure_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_closure_type_not_null" NOT NULL closure_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_end_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_end_date_not_null" NOT NULL end_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_is_special_working_day_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_is_special_working_day_not_null" NOT NULL is_special_working_day; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_partial_windows_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_partial_windows_json_not_null" NOT NULL partial_windows_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_special_windows_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_special_windows_json_not_null" NOT NULL special_windows_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operational_closures_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."operational_closures" ADD CONSTRAINT "operational_closures_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_config_not_null" NOT NULL config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_is_included_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_is_included_not_null" NOT NULL is_included; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_addons_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_addons" ADD CONSTRAINT "package_addons_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_benefit_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_benefit_type_not_null" NOT NULL benefit_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_config_not_null" NOT NULL config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_benefits_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_benefits" ADD CONSTRAINT "package_benefits_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_items_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_items" ADD CONSTRAINT "package_items_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_min_charge_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_min_charge_not_null" NOT NULL min_charge; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_pricing_bands_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_pricing_bands_not_null" NOT NULL pricing_bands; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_pricing_model_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_pricing_model_not_null" NOT NULL pricing_model; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_unit_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_unit_price_not_null" NOT NULL unit_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_pricing_rules_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_pricing_rules" ADD CONSTRAINT "package_pricing_rules_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_balance_after_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_balance_after_not_null" NOT NULL balance_after; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_balance_before_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_balance_before_not_null" NOT NULL balance_before; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_quantity_redeemed_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_quantity_redeemed_not_null" NOT NULL quantity_redeemed; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_redeemed_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_redeemed_by_not_null" NOT NULL redeemed_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_redemption_logs_redemption_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_redemption_logs" ADD CONSTRAINT "package_redemption_logs_redemption_date_not_null" NOT NULL redemption_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_all_cities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_all_cities_not_null" NOT NULL all_cities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_city_ids_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_city_ids_not_null" NOT NULL city_ids; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_included_services_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_included_services_json_not_null" NOT NULL included_services_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_package_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_package_id_not_null" NOT NULL package_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_pricing_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_pricing_json_not_null" NOT NULL pricing_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_validity_days_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_validity_days_not_null" NOT NULL validity_days; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_version_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_version_number_not_null" NOT NULL version_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'package_versions_zone_ids_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."package_versions" ADD CONSTRAINT "package_versions_zone_ids_not_null" NOT NULL zone_ids; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_city_zone_eligibility_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_city_zone_eligibility_not_null" NOT NULL city_zone_eligibility; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_pricing_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_pricing_config_not_null" NOT NULL pricing_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'packages_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."packages" ADD CONSTRAINT "packages_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_allocated_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_allocated_amount_not_null" NOT NULL allocated_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_allocated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_allocated_at_not_null" NOT NULL allocated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_allocated_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_allocated_by_not_null" NOT NULL allocated_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_payment_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_not_null" NOT NULL payment_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_allocations_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_allocations" ADD CONSTRAINT "payment_allocations_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_payment_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_payment_id_not_null" NOT NULL payment_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_correction_events_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_correction_events" ADD CONSTRAINT "payment_correction_events_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_new_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_new_status_not_null" NOT NULL new_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_verification_events_payment_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payment_verification_events" ADD CONSTRAINT "payment_verification_events_payment_id_not_null" NOT NULL payment_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_currency_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_currency_code_not_null" NOT NULL currency_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_payment_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_payment_date_not_null" NOT NULL payment_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_payment_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_payment_mode_not_null" NOT NULL payment_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_receipt_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_receipt_number_not_null" NOT NULL receipt_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_receiving_account_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_receiving_account_id_not_null" NOT NULL receiving_account_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_recorded_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_recorded_at_not_null" NOT NULL recorded_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_recorded_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_recorded_by_not_null" NOT NULL recorded_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_verification_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payments" ADD CONSTRAINT "payments_verification_status_not_null" NOT NULL verification_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_action_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_action_not_null" NOT NULL action; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_audit_events_payroll_run_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_audit_events" ADD CONSTRAINT "payroll_audit_events_payroll_run_id_not_null" NOT NULL payroll_run_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_description_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_description_not_null" NOT NULL description; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_earning_component_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_earning_component_code_not_null" NOT NULL earning_component_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_earning_component_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_earning_component_type_not_null" NOT NULL earning_component_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_is_deduction_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_is_deduction_not_null" NOT NULL is_deduction; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_metadata_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_metadata_not_null" NOT NULL metadata; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_payroll_run_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_payroll_run_id_not_null" NOT NULL payroll_run_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_quantity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_quantity_not_null" NOT NULL quantity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_rate_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_rate_not_null" NOT NULL rate; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_items" ADD CONSTRAINT "payroll_items_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_end_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_end_date_not_null" NOT NULL end_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_period_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_period_code_not_null" NOT NULL period_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_period_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_period_type_not_null" NOT NULL period_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_total_deductions_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_total_deductions_not_null" NOT NULL total_deductions; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_total_gross_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_total_gross_not_null" NOT NULL total_gross; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_total_net_payable_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_total_net_payable_not_null" NOT NULL total_net_payable; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_total_settled_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_total_settled_not_null" NOT NULL total_settled; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."payroll_runs" ADD CONSTRAINT "payroll_runs_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_addon_definitions_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_addon_definitions_not_null" NOT NULL addon_definitions; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_base_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_base_price_not_null" NOT NULL base_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_currency_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_currency_not_null" NOT NULL currency; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_discount_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_discount_amount_not_null" NOT NULL discount_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_final_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_final_price_not_null" NOT NULL final_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_frequencies_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_frequencies_not_null" NOT NULL frequencies; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_package_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_package_version_not_null" NOT NULL package_version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_pricing_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_pricing_snapshot_not_null" NOT NULL pricing_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_purchased_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_purchased_at_not_null" NOT NULL purchased_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_quantities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_quantities_not_null" NOT NULL quantities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_sale_reference_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_sale_reference_not_null" NOT NULL sale_reference; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_service_definitions_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_service_definitions_not_null" NOT NULL service_definitions; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_terms_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_terms_not_null" NOT NULL terms; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_snapshots_validity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."purchase_snapshots" ADD CONSTRAINT "purchase_snapshots_validity_not_null" NOT NULL validity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_account_identifier_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_account_identifier_not_null" NOT NULL account_identifier; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_account_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_account_type_not_null" NOT NULL account_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_is_default_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_is_default_not_null" NOT NULL is_default; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receiving_accounts_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."receiving_accounts" ADD CONSTRAINT "receiving_accounts_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_payment_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_payment_id_not_null" NOT NULL payment_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_payout_account_details_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_payout_account_details_not_null" NOT NULL payout_account_details; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_refund_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_refund_number_not_null" NOT NULL refund_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_requested_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_requested_by_not_null" NOT NULL requested_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."refund_requests" ADD CONSTRAINT "refund_requests_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_route_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_route_id_not_null" NOT NULL route_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_sequence_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_sequence_order_not_null" NOT NULL sequence_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_stops_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_stops" ADD CONSTRAINT "route_stops_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_cover_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_cover_staff_id_not_null" NOT NULL cover_staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_end_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_end_date_not_null" NOT NULL end_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_route_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_route_id_not_null" NOT NULL route_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'route_temp_assignments_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."route_temp_assignments" ADD CONSTRAINT "route_temp_assignments_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'routes_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."routes" ADD CONSTRAINT "routes_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payment_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payment_date_not_null" NOT NULL payment_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payment_method_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payment_method_not_null" NOT NULL payment_method; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_payroll_run_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_payroll_run_id_not_null" NOT NULL payroll_run_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_recorded_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_recorded_by_not_null" NOT NULL recorded_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_settlements_verification_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."salary_settlements" ADD CONSTRAINT "salary_settlements_verification_status_not_null" NOT NULL verification_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_categories_display_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_categories" ADD CONSTRAINT "service_categories_display_name_not_null" NOT NULL display_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_categories_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_categories" ADD CONSTRAINT "service_categories_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_categories_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_categories" ADD CONSTRAINT "service_categories_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_checklist_results_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_checklist_results_not_null" NOT NULL checklist_results; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_customer_confirmation_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_customer_confirmation_not_null" NOT NULL customer_confirmation; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_job_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_job_id_not_null" NOT NULL job_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_measurements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_measurements_not_null" NOT NULL measurements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_outcome_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_outcome_not_null" NOT NULL outcome; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_proof_photos_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_proof_photos_not_null" NOT NULL proof_photos; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_executions_started_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_executions" ADD CONSTRAINT "service_executions_started_at_not_null" NOT NULL started_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_blackout_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_blackout_config_not_null" NOT NULL blackout_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_carry_forward_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_carry_forward_policy_not_null" NOT NULL carry_forward_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_frequency_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_frequency_type_not_null" NOT NULL frequency_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_interval_unit_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_interval_unit_not_null" NOT NULL interval_unit; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_interval_value_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_interval_value_not_null" NOT NULL interval_value; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_missed_visit_policy_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_missed_visit_policy_not_null" NOT NULL missed_visit_policy; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_recurrence_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_recurrence_config_not_null" NOT NULL recurrence_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_timezone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_timezone_not_null" NOT NULL timezone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_frequencies_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_frequencies" ADD CONSTRAINT "service_frequencies_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_addon_name_snapshot_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_addon_name_snapshot_not_null" NOT NULL addon_name_snapshot; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_checklist_results_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_checklist_results_not_null" NOT NULL checklist_results; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_execution_mode_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_execution_mode_not_null" NOT NULL execution_mode; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_is_required_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_is_required_not_null" NOT NULL is_required; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_job_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_job_id_not_null" NOT NULL job_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_proof_urls_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_proof_urls_not_null" NOT NULL proof_urls; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_job_addons_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_job_addons" ADD CONSTRAINT "service_job_addons_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_after_photos_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_after_photos_not_null" NOT NULL after_photos; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_asset_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_asset_type_not_null" NOT NULL asset_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_before_photos_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_before_photos_not_null" NOT NULL before_photos; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_booking_source_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_booking_source_not_null" NOT NULL booking_source; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_checklist_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_checklist_requirements_not_null" NOT NULL checklist_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_entitlement_consumed_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_entitlement_consumed_not_null" NOT NULL entitlement_consumed; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_is_billable_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_is_billable_not_null" NOT NULL is_billable; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_location_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_location_id_not_null" NOT NULL location_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_payment_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_payment_status_not_null" NOT NULL payment_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_proof_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_proof_requirements_not_null" NOT NULL proof_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_service_payload_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_service_payload_not_null" NOT NULL service_payload; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_service_price_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_service_price_not_null" NOT NULL service_price; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_timezone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_timezone_not_null" NOT NULL timezone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_jobs_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_jobs" ADD CONSTRAINT "service_jobs_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_address_text_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_address_text_not_null" NOT NULL address_text; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_address_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_address_type_not_null" NOT NULL address_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_is_primary_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_is_primary_not_null" NOT NULL is_primary; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_label_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_label_not_null" NOT NULL label; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_locations_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_locations" ADD CONSTRAINT "service_locations_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_car_not_present_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_car_not_present_not_null" NOT NULL car_not_present; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_client_mutation_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_client_mutation_id_not_null" NOT NULL client_mutation_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_completed_at_device_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_completed_at_device_not_null" NOT NULL completed_at_device; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_conflict_resolved_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_conflict_resolved_not_null" NOT NULL conflict_resolved; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_service_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_service_date_not_null" NOT NULL service_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_source_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_source_not_null" NOT NULL source; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_logs_synced_at_server_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_logs" ADD CONSTRAINT "service_logs_synced_at_server_not_null" NOT NULL synced_at_server; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_all_cities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_all_cities_not_null" NOT NULL all_cities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_changed_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_changed_by_not_null" NOT NULL changed_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_city_ids_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_city_ids_not_null" NOT NULL city_ids; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_config_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_config_json_not_null" NOT NULL config_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_pricing_json_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_pricing_json_not_null" NOT NULL pricing_json; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'service_versions_zone_ids_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."service_versions" ADD CONSTRAINT "service_versions_zone_ids_not_null" NOT NULL zone_ids; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_asset_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_asset_type_not_null" NOT NULL asset_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_buffer_after_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_buffer_after_minutes_not_null" NOT NULL buffer_after_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_buffer_before_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_buffer_before_minutes_not_null" NOT NULL buffer_before_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_checklist_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_checklist_requirements_not_null" NOT NULL checklist_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_city_zone_applicability_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_city_zone_applicability_not_null" NOT NULL city_zone_applicability; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_execution_config_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_execution_config_not_null" NOT NULL execution_config; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_expected_duration_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_expected_duration_minutes_not_null" NOT NULL expected_duration_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_photo_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_photo_requirements_not_null" NOT NULL photo_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_required_skills_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_required_skills_not_null" NOT NULL required_skills; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_sort_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_sort_order_not_null" NOT NULL sort_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_version_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."services" ADD CONSTRAINT "services_version_not_null" NOT NULL version; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_early_departure_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_early_departure_minutes_not_null" NOT NULL early_departure_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_end_time_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_end_time_not_null" NOT NULL end_time; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_full_day_hours_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_full_day_hours_not_null" NOT NULL full_day_hours; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_grace_late_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_grace_late_minutes_not_null" NOT NULL grace_late_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_half_day_hours_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_half_day_hours_not_null" NOT NULL half_day_hours; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_start_time_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_start_time_not_null" NOT NULL start_time; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shift_definitions_timezone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."shift_definitions" ADD CONSTRAINT "shift_definitions_timezone_not_null" NOT NULL timezone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_buffer_after_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_buffer_after_minutes_not_null" NOT NULL buffer_after_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_buffer_before_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_buffer_before_minutes_not_null" NOT NULL buffer_before_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_duration_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_duration_minutes_not_null" NOT NULL duration_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_expires_at_not_null" NOT NULL expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_slot_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_slot_date_not_null" NOT NULL slot_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_slot_time_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_slot_time_not_null" NOT NULL slot_time; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'slot_reservations_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."slot_reservations" ADD CONSTRAINT "slot_reservations_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_asset_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_asset_id_not_null" NOT NULL asset_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_contract_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_contract_id_not_null" NOT NULL contract_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_hotspot_detected_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_hotspot_detected_not_null" NOT NULL hotspot_detected; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_inspected_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_inspected_at_not_null" NOT NULL inspected_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_inspection_records_panel_count_checked_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_inspection_records" ADD CONSTRAINT "solar_inspection_records_panel_count_checked_not_null" NOT NULL panel_count_checked; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_location_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_location_id_not_null" NOT NULL location_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_panel_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_panel_count_not_null" NOT NULL panel_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_installations_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_installations" ADD CONSTRAINT "solar_installations_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_billing_amc_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_billing_amc_not_null" NOT NULL min_billing_amc; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_billing_onetime_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_billing_onetime_not_null" NOT NULL min_billing_onetime; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_min_panels_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_min_panels_not_null" NOT NULL min_panels; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_per_panel_rate_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_per_panel_rate_not_null" NOT NULL per_panel_rate; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_tier_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_tier_name_not_null" NOT NULL tier_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_pricing_tiers_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_pricing_tiers" ADD CONSTRAINT "solar_pricing_tiers_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_approval_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_approval_status_not_null" NOT NULL approval_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_discrepancy_count_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_discrepancy_count_not_null" NOT NULL discrepancy_count; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_estimate_method_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_estimate_method_not_null" NOT NULL estimate_method; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_is_estimate_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_is_estimate_not_null" NOT NULL is_estimate; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_job_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_job_id_not_null" NOT NULL job_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'solar_verifications_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."solar_verifications" ADD CONSTRAINT "solar_verifications_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_allowed_cities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_allowed_cities_not_null" NOT NULL allowed_cities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_allowed_zones_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_allowed_zones_not_null" NOT NULL allowed_zones; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_can_car_wash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_can_car_wash_not_null" NOT NULL can_car_wash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_can_dcc_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_can_dcc_not_null" NOT NULL can_dcc; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_can_detailing_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_can_detailing_not_null" NOT NULL can_detailing; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_can_solar_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_can_solar_not_null" NOT NULL can_solar; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designation_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_designation_id_not_null" NOT NULL designation_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_documents_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_documents_not_null" NOT NULL documents; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_employment_status_not_null" NOT NULL employment_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_employment_type_not_null" NOT NULL employment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_equipment_available_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_equipment_available_not_null" NOT NULL equipment_available; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_phone_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_phone_not_null" NOT NULL phone; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_service_capabilities_not_null" NOT NULL service_capabilities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_staff_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_staff_code_not_null" NOT NULL staff_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_work_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff" ADD CONSTRAINT "staff_work_type_not_null" NOT NULL work_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_approved_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_approved_by_not_null" NOT NULL approved_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_issued_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_issued_date_not_null" NOT NULL issued_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_recovery_per_period_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_recovery_per_period_not_null" NOT NULL recovery_per_period; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_remaining_balance_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_remaining_balance_not_null" NOT NULL remaining_balance; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_advances_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_advances" ADD CONSTRAINT "staff_advances_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_assigned_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_assigned_at_not_null" NOT NULL assigned_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_assigned_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_assigned_by_not_null" NOT NULL assigned_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_assignments_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_assignments" ADD CONSTRAINT "staff_assignments_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_applies_to_checkin_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_applies_to_checkin_not_null" NOT NULL applies_to_checkin; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_applies_to_checkout_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_applies_to_checkout_not_null" NOT NULL applies_to_checkout; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_latitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_latitude_not_null" NOT NULL latitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_longitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_longitude_not_null" NOT NULL longitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_radius_meters_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_radius_meters_not_null" NOT NULL radius_meters; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_locations_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_locations" ADD CONSTRAINT "staff_attendance_locations_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_attendance_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_attendance_date_not_null" NOT NULL attendance_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkin_device_mismatch_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkin_device_mismatch_not_null" NOT NULL checkin_device_mismatch; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkin_geofence_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkin_geofence_status_not_null" NOT NULL checkin_geofence_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_device_mismatch_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_device_mismatch_not_null" NOT NULL checkout_device_mismatch; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_geofence_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_geofence_status_not_null" NOT NULL checkout_geofence_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_checkout_outside_confirmed_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_checkout_outside_confirmed_not_null" NOT NULL checkout_outside_confirmed; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_early_departure_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_early_departure_minutes_not_null" NOT NULL early_departure_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_is_early_departure_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_is_early_departure_not_null" NOT NULL is_early_departure; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_is_late_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_is_late_not_null" NOT NULL is_late; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_late_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_late_minutes_not_null" NOT NULL late_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_overtime_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_overtime_minutes_not_null" NOT NULL overtime_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_verification_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_verification_status_not_null" NOT NULL verification_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_attendance_logs_worked_hours_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_attendance_logs" ADD CONSTRAINT "staff_attendance_logs_worked_hours_not_null" NOT NULL worked_hours; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_failed_attempts_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_failed_attempts_not_null" NOT NULL failed_attempts; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_pin_hash_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_pin_hash_not_null" NOT NULL pin_hash; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_pin_length_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_pin_length_not_null" NOT NULL pin_length; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_auth_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_auth" ADD CONSTRAINT "staff_auth_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_authorized_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_authorized_by_not_null" NOT NULL authorized_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_capability_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_capability_type_not_null" NOT NULL capability_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_is_allowed_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_is_allowed_not_null" NOT NULL is_allowed; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_target_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_target_id_not_null" NOT NULL target_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_capability_overrides_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_capability_overrides" ADD CONSTRAINT "staff_capability_overrides_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_attendance_adjustment_rules_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_attendance_adjustment_rules_not_null" NOT NULL attendance_adjustment_rules; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_base_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_base_amount_not_null" NOT NULL base_amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_deduction_rules_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_deduction_rules_not_null" NOT NULL deduction_rules; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_effective_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_effective_from_not_null" NOT NULL effective_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_incentive_rules_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_incentive_rules_not_null" NOT NULL incentive_rules; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_model_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_model_type_not_null" NOT NULL model_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_overtime_hourly_rate_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_overtime_hourly_rate_not_null" NOT NULL overtime_hourly_rate; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_per_unit_rate_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_per_unit_rate_not_null" NOT NULL per_unit_rate; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_rule_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_rule_name_not_null" NOT NULL rule_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_compensation_configs_version_number_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_compensation_configs" ADD CONSTRAINT "staff_compensation_configs_version_number_not_null" NOT NULL version_number; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_authorities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_authorities_not_null" NOT NULL authorities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_hierarchy_level_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_hierarchy_level_not_null" NOT NULL hierarchy_level; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_is_supervisory_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_is_supervisory_not_null" NOT NULL is_supervisory; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_is_system_protected_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_is_system_protected_not_null" NOT NULL is_system_protected; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_designations_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_designations" ADD CONSTRAINT "staff_designations_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_actor_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_actor_not_null" NOT NULL actor; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_audit_events_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_audit_events" ADD CONSTRAINT "staff_employment_audit_events_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_designation_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_designation_code_not_null" NOT NULL designation_code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_employment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_employment_type_not_null" NOT NULL employment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_is_current_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_is_current_not_null" NOT NULL is_current; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_joining_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_joining_date_not_null" NOT NULL joining_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_employment_periods_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_employment_periods" ADD CONSTRAINT "staff_employment_periods_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_doc_number_masked_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_doc_number_masked_not_null" NOT NULL doc_number_masked; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_doc_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_doc_type_not_null" NOT NULL doc_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_storage_key_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_storage_key_not_null" NOT NULL storage_key; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_kyc_documents_verification_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_kyc_documents" ADD CONSTRAINT "staff_kyc_documents_verification_status_not_null" NOT NULL verification_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_expires_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_expires_at_not_null" NOT NULL expires_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_requested_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_requested_at_not_null" NOT NULL requested_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_requested_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_requested_by_not_null" NOT NULL requested_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_location_pings_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_location_pings" ADD CONSTRAINT "staff_location_pings_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_captured_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_captured_at_not_null" NOT NULL captured_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_is_valid_fix_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_is_valid_fix_not_null" NOT NULL is_valid_fix; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_latitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_latitude_not_null" NOT NULL latitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_longitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_longitude_not_null" NOT NULL longitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_recorded_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_recorded_at_not_null" NOT NULL recorded_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_locations_trigger_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_locations" ADD CONSTRAINT "staff_locations_trigger_type_not_null" NOT NULL trigger_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_acceptance_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_acceptance_status_not_null" NOT NULL acceptance_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_assignment_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_assignment_date_not_null" NOT NULL assignment_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_assignment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_assignment_type_not_null" NOT NULL assignment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_city_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_city_id_not_null" NOT NULL city_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_operational_assignments_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_operational_assignments" ADD CONSTRAINT "staff_operational_assignments_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_sequence_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_sequence_order_not_null" NOT NULL sequence_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_route_sequences_updated_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_route_sequences" ADD CONSTRAINT "staff_route_sequences_updated_by_not_null" NOT NULL updated_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_is_enabled_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_is_enabled_not_null" NOT NULL is_enabled; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_service_category_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_service_category_id_not_null" NOT NULL service_category_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_service_capabilities_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_service_capabilities" ADD CONSTRAINT "staff_service_capabilities_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_arrived_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_arrived_at_not_null" NOT NULL arrived_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_dwell_minutes_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_dwell_minutes_not_null" NOT NULL dwell_minutes; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_latitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_latitude_not_null" NOT NULL latitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_longitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_longitude_not_null" NOT NULL longitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_stoppage_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_stoppage_date_not_null" NOT NULL stoppage_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_stoppages_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_stoppages" ADD CONSTRAINT "staff_stoppages_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_current_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_current_status_not_null" NOT NULL current_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_last_latitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_last_latitude_not_null" NOT NULL last_latitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_last_longitude_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_last_longitude_not_null" NOT NULL last_longitude; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_last_seen_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_last_seen_at_not_null" NOT NULL last_seen_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_today_distance_meters_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_today_distance_meters_not_null" NOT NULL today_distance_meters; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_tracking_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_tracking_date_not_null" NOT NULL tracking_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_current_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_current" ADD CONSTRAINT "staff_tracking_current_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_event_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_event_date_not_null" NOT NULL event_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_event_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_event_type_not_null" NOT NULL event_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_occurred_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_occurred_at_not_null" NOT NULL occurred_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_severity_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_severity_not_null" NOT NULL severity; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_tracking_events_title_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_tracking_events" ADD CONSTRAINT "staff_tracking_events_title_not_null" NOT NULL title; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_addon_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_addon_id_not_null" NOT NULL addon_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_is_enabled_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_is_enabled_not_null" NOT NULL is_enabled; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_addon_capabilities_staff_type_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_addon_capabilities" ADD CONSTRAINT "staff_type_addon_capabilities_staff_type_id_not_null" NOT NULL staff_type_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_is_enabled_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_is_enabled_not_null" NOT NULL is_enabled; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_service_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_service_id_not_null" NOT NULL service_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_type_service_capabilities_staff_type_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_type_service_capabilities" ADD CONSTRAINT "staff_type_service_capabilities_staff_type_id_not_null" NOT NULL staff_type_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_default_addon_capabilities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_default_addon_capabilities_not_null" NOT NULL default_addon_capabilities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_default_service_capabilities_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_default_service_capabilities_not_null" NOT NULL default_service_capabilities; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_equipment_requirements_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_equipment_requirements_not_null" NOT NULL equipment_requirements; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_operational_restrictions_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_operational_restrictions_not_null" NOT NULL operational_restrictions; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_types_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_types" ADD CONSTRAINT "staff_types_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_created_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_created_by_not_null" NOT NULL created_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_effective_from_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_effective_from_not_null" NOT NULL effective_from; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staff_weekly_off_schedules_weekly_off_days_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."staff_weekly_off_schedules" ADD CONSTRAINT "staff_weekly_off_schedules_weekly_off_days_not_null" NOT NULL weekly_off_days; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_schedule_tag_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_schedule_tag_not_null" NOT NULL schedule_tag; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_subscription_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_subscription_id_not_null" NOT NULL subscription_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_vehicles_vehicle_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscription_vehicles" ADD CONSTRAINT "subscription_vehicles_vehicle_id_not_null" NOT NULL vehicle_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_package_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_package_name_not_null" NOT NULL package_name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_packages_purchased_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_packages_purchased_not_null" NOT NULL packages_purchased; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_rotation_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_rotation_type_not_null" NOT NULL rotation_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_service_category_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_service_category_id_not_null" NOT NULL service_category_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_start_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_start_date_not_null" NOT NULL start_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_status_not_null" NOT NULL status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."subscriptions" ADD CONSTRAINT "subscriptions_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_admin_user_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_admin_user_id_not_null" NOT NULL admin_user_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_business_unit_access_role_scope_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_business_unit_access" ADD CONSTRAINT "user_business_unit_access_role_scope_not_null" NOT NULL role_scope; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_admin_user_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_admin_user_id_not_null" NOT NULL admin_user_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_city_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_city_id_not_null" NOT NULL city_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_city_access_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_city_access" ADD CONSTRAINT "user_city_access_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_admin_user_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_admin_user_id_not_null" NOT NULL admin_user_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_zone_access_zone_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."user_zone_access" ADD CONSTRAINT "user_zone_access_zone_id_not_null" NOT NULL zone_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_label_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_label_not_null" NOT NULL label; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_sort_order_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_sort_order_not_null" NOT NULL sort_order; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicle_segments_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicle_segments" ADD CONSTRAINT "vehicle_segments_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_registration_no_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_registration_no_not_null" NOT NULL registration_no; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vehicles_vehicle_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."vehicles" ADD CONSTRAINT "vehicles_vehicle_type_not_null" NOT NULL vehicle_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_assigned_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_assigned_at_not_null" NOT NULL assigned_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_assignment_type_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_assignment_type_not_null" NOT NULL assignment_type; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_staff_id_not_null" NOT NULL staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_work_occurrence_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_assignments" ADD CONSTRAINT "work_assignments_work_occurrence_id_not_null" NOT NULL work_occurrence_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_booking_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_booking_id_not_null" NOT NULL booking_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_scheduled_date_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_scheduled_date_not_null" NOT NULL scheduled_date; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_updated_at_not_null" NOT NULL updated_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_occurrences_work_status_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_occurrences" ADD CONSTRAINT "work_occurrences_work_status_not_null" NOT NULL work_status; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_authorized_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_authorized_by_not_null" NOT NULL authorized_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_effective_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_effective_at_not_null" NOT NULL effective_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_original_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_original_staff_id_not_null" NOT NULL original_staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_preserves_original_ownership_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_preserves_original_ownership_not_null" NOT NULL preserves_original_ownership; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_substitute_staff_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_substitute_staff_id_not_null" NOT NULL substitute_staff_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_substitution_history_work_occurrence_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."work_substitution_history" ADD CONSTRAINT "work_substitution_history_work_occurrence_id_not_null" NOT NULL work_occurrence_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_amount_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_amount_not_null" NOT NULL amount; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_approved_by_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_approved_by_not_null" NOT NULL approved_by; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_business_unit_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_business_unit_id_not_null" NOT NULL business_unit_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_customer_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_customer_id_not_null" NOT NULL customer_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_invoice_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_invoice_id_not_null" NOT NULL invoice_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'write_off_records_reason_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."write_off_records" ADD CONSTRAINT "write_off_records_reason_not_null" NOT NULL reason; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_city_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_city_id_not_null" NOT NULL city_id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_code_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_code_not_null" NOT NULL code; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_created_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_created_at_not_null" NOT NULL created_at; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_id_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_id_not_null" NOT NULL id; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_is_active_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_is_active_not_null" NOT NULL is_active; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_name_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_name_not_null" NOT NULL name; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'zones_updated_at_not_null' AND connamespace = 'public'::regnamespace) THEN ALTER TABLE public."zones" ADD CONSTRAINT "zones_updated_at_not_null" NOT NULL updated_at; END IF; END $$;

CREATE INDEX IF NOT EXISTS idx_admin_notification_reads_recipient ON public.admin_notification_reads USING btree (recipient_key, read_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_bu_city ON public.admin_notifications USING btree (business_unit_id, city_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_category ON public.admin_notifications USING btree (category, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_target_roles ON public.admin_notifications USING gin (target_roles);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_unread_created ON public.admin_notifications USING btree (is_read, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_notifications_dedupe_key ON public.admin_notifications USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_admin_push_subs_active ON public.admin_push_subscriptions USING btree (is_active) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_admin_sec_events_created ON public.admin_security_events USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_sec_events_type ON public.admin_security_events USING btree (event_type);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_admin ON public.admin_trusted_devices USING btree (admin_id) WHERE (revoked_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_hash ON public.admin_trusted_devices USING btree (token_hash) WHERE (revoked_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_attendance_audit_staff_date ON public.attendance_audit_events USING btree (staff_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_geofence_audit_geofence_id ON public.attendance_geofence_audit_events USING btree (geofence_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_geofences_effective ON public.attendance_geofences USING btree (status, effective_from, effective_until);
CREATE INDEX IF NOT EXISTS idx_attendance_geofences_scope_status ON public.attendance_geofences USING btree (business_unit_id, city_id, zone_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.audit_logs USING btree (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON public.audit_logs USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expires ON public.auth_rate_limits USING btree (expires_at);
CREATE INDEX IF NOT EXISTS idx_session_admin_active ON public.auth_sessions USING btree (admin_id) WHERE ((revoked_at IS NULL) AND ((user_type)::text = 'admin'::text));
CREATE INDEX IF NOT EXISTS idx_session_expiry ON public.auth_sessions USING btree (expires_at);
CREATE INDEX IF NOT EXISTS idx_session_staff_active ON public.auth_sessions USING btree (staff_id) WHERE (revoked_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_session_valid ON public.auth_sessions USING btree (token_hash) WHERE (revoked_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_booking_addons_booking ON public.booking_addons USING btree (booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_consumables_booking ON public.booking_consumables USING btree (booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_consumables_customer_status ON public.booking_consumables USING btree (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_booking_consumables_due ON public.booking_consumables USING btree (next_due_date) WHERE (((status)::text = 'active'::text) AND (next_due_date IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON public.bookings USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_solar ON public.bookings USING btree (solar_id) WHERE (solar_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings USING btree (status);
CREATE INDEX IF NOT EXISTS idx_bookings_vehicle ON public.bookings USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_cities_bu ON public.cities USING btree (business_unit_id) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_contract_amendments_contract ON public.contract_amendments USING btree (contract_id, amended_at DESC);
CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON public.contract_events USING btree (contract_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contract_staff_contract ON public.contract_staff_assignments USING btree (contract_id, assigned_at DESC);
CREATE INDEX IF NOT EXISTS idx_contracts_asset ON public.contracts USING btree (asset_type, asset_id);
CREATE INDEX IF NOT EXISTS idx_contracts_customer_status ON public.contracts USING btree (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_end_date_status ON public.contracts USING btree (end_date, status);
CREATE INDEX IF NOT EXISTS idx_contracts_scope_status ON public.contracts USING btree (business_unit_id, city_id, zone_id, status);
CREATE INDEX IF NOT EXISTS idx_cust_pkgs_category ON public.customer_packages USING btree (service_category_id);
CREATE INDEX IF NOT EXISTS idx_cust_pkgs_customer ON public.customer_packages USING btree (customer_id, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_cust_pkgs_status_expiry ON public.customer_packages USING btree (status, expiry_date) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_cust_pkgs_vehicle ON public.customer_packages USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_customers_active ON public.customers USING btree (is_active) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_customers_car_color ON public.customers USING btree (car_color) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_customers_car_make ON public.customers USING btree (car_make) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_customers_is_lead ON public.customers USING btree (is_lead) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_customers_lead_status ON public.customers USING btree (lead_status) WHERE ((is_lead = true) AND (deleted_at IS NULL));
CREATE INDEX IF NOT EXISTS idx_customers_name_hi ON public.customers USING btree (name_hi) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers USING btree (phone);
CREATE INDEX IF NOT EXISTS idx_customers_provenance ON public.customers USING btree (source_sheet_name, source_row_index);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_phone ON public.customers USING btree (phone) WHERE ((deleted_at IS NULL) AND (phone IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_dcc_jobs_date_staff ON public.dcc_daily_jobs USING btree (job_date, assigned_staff_id);
CREATE INDEX IF NOT EXISTS idx_dcc_jobs_date_status ON public.dcc_daily_jobs USING btree (job_date, status);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON public.domain_outbox_events USING btree (status, next_retry_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'failed'::character varying])::text[]));
CREATE INDEX IF NOT EXISTS idx_entitlement_accounts_customer ON public.entitlement_accounts USING btree (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_entitlement_accounts_snapshot ON public.entitlement_accounts USING btree (purchase_snapshot_id);
CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_account ON public.entitlement_ledger USING btree (entitlement_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_entity_tags_lookup ON public.entity_marketing_tags USING btree (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_bu_cust_date ON public.financial_ledger_entries USING btree (business_unit_id, customer_id, effective_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_source ON public.financial_ledger_entries USING btree (source_document_type, source_document_id);
CREATE INDEX IF NOT EXISTS idx_holiday_blackouts_date ON public.holiday_blackouts USING btree (blackout_date, city, zone);
CREATE INDEX IF NOT EXISTS idx_hybrid_components_health ON public.hybrid_membership_components USING btree (status, updated_at);
CREATE INDEX IF NOT EXISTS idx_hybrid_components_recovery ON public.hybrid_membership_components USING btree (status, next_retry_at, last_attempt_at);
CREATE INDEX IF NOT EXISTS idx_hybrid_events_membership ON public.hybrid_membership_events USING btree (membership_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hybrid_renewal_components_status ON public.hybrid_membership_renewal_components USING btree (status, updated_at);
CREATE INDEX IF NOT EXISTS idx_hybrid_renewals_membership ON public.hybrid_membership_renewals USING btree (membership_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hybrid_renewal_payment_reference ON public.hybrid_membership_renewals USING btree (payment_reference) WHERE (payment_reference IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_hybrid_memberships_customer ON public.hybrid_memberships USING btree (customer_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hybrid_membership_payment_reference ON public.hybrid_memberships USING btree (payment_reference) WHERE (payment_reference IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hybrid_active_package_code ON public.hybrid_packages USING btree (package_code) WHERE ((status)::text = 'active'::text);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON public.idempotency_keys USING btree (expires_at);
CREATE INDEX IF NOT EXISTS idx_invoices_bu_cust_status ON public.invoices USING btree (business_unit_id, customer_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_due_outstanding ON public.invoices USING btree (due_date, status) WHERE (outstanding_balance > (0)::numeric);
CREATE INDEX IF NOT EXISTS idx_job_applications_created_at ON public.job_applications USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_applications_mobile ON public.job_applications USING btree (mobile);
CREATE INDEX IF NOT EXISTS idx_job_applications_status ON public.job_applications USING btree (status);
CREATE INDEX IF NOT EXISTS idx_job_exec_logs_name_started ON public.job_execution_logs USING btree (job_name, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_stage_city ON public.leads USING btree (lead_stage, city_id) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_media_assets_entity ON public.media_assets USING btree (entity_type, entity_id, media_slot);
CREATE INDEX IF NOT EXISTS idx_pkg_pricing_lookup ON public.package_pricing_rules USING btree (package_id, is_active, city, zone, vehicle_segment);
CREATE INDEX IF NOT EXISTS idx_pkg_redemptions_customer ON public.package_redemption_logs USING btree (customer_id, redemption_date DESC);
CREATE INDEX IF NOT EXISTS idx_pkg_redemptions_package ON public.package_redemption_logs USING btree (package_id, redemption_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pkg_redemption_service_job ON public.package_redemption_logs USING btree (service_job_id) WHERE (service_job_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_packages_main_service_status ON public.packages USING btree (main_service_id, status);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_booking ON public.payment_allocations USING btree (booking_id) WHERE ((status)::text = 'active'::text);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment ON public.payment_allocations USING btree (payment_id) WHERE ((status)::text = 'active'::text);
CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_date_account ON public.payments USING btree (payment_date, receiving_account_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments USING btree (verification_status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_item_occ_base_piece_rate ON public.payroll_items USING btree (work_occurrence_id, staff_id) WHERE ((work_occurrence_id IS NOT NULL) AND ((earning_component_type)::text = ANY ((ARRAY['per_job_fee'::character varying, 'per_car_fee'::character varying])::text[])) AND ((status)::text <> 'voided'::text));
CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_item_occ_component ON public.payroll_items USING btree (work_occurrence_id, staff_id, earning_component_code) WHERE ((work_occurrence_id IS NOT NULL) AND ((status)::text <> 'voided'::text));
CREATE INDEX IF NOT EXISTS idx_purchase_snapshots_customer ON public.purchase_snapshots USING btree (customer_id, purchased_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_receiving_accounts_default_per_type ON public.receiving_accounts USING btree (business_unit_id, account_type) WHERE ((is_default = true) AND (is_active = true));
CREATE INDEX IF NOT EXISTS idx_route_stops_customer ON public.route_stops USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_route_stops_route_seq ON public.route_stops USING btree (route_id, sequence_order);
CREATE INDEX IF NOT EXISTS idx_route_stops_sub ON public.route_stops USING btree (subscription_id);
CREATE INDEX IF NOT EXISTS idx_route_stops_vehicle ON public.route_stops USING btree (vehicle_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_route_stops_active_seq ON public.route_stops USING btree (route_id, sequence_order) WHERE (is_active = true);
CREATE UNIQUE INDEX IF NOT EXISTS uq_route_sub_veh_stop_entry ON public.route_stops USING btree (route_id, subscription_id, COALESCE(vehicle_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_route_temp_active_dates ON public.route_temp_assignments USING btree (route_id, start_date, end_date) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_routes_staff ON public.routes USING btree (staff_id) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_routes_status_staff ON public.routes USING btree (status, assigned_staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_routes_code_ci ON public.routes USING btree (upper(TRIM(BOTH FROM route_code)));
CREATE INDEX IF NOT EXISTS idx_salary_settlements_run_staff ON public.salary_settlements USING btree (payroll_run_id, staff_id);
CREATE INDEX IF NOT EXISTS idx_service_executions_job ON public.service_executions USING btree (job_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_executions_client_mutation ON public.service_executions USING btree (client_mutation_id) WHERE (client_mutation_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_executions_terminal_job ON public.service_executions USING btree (job_id) WHERE ((outcome)::text = ANY (ARRAY[('completed'::character varying)::text, ('partial_exception'::character varying)::text, ('failed'::character varying)::text, ('no_show'::character varying)::text, ('unable_to_complete'::character varying)::text]));
CREATE INDEX IF NOT EXISTS idx_service_job_addons_job ON public.service_job_addons USING btree (job_id);
CREATE INDEX IF NOT EXISTS idx_jobs_category_status ON public.service_jobs USING btree (service_category_id, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_jobs_panel_count ON public.service_jobs USING btree (panel_count) WHERE (panel_count IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON public.service_jobs USING btree (status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_auto_verify ON public.service_jobs USING btree (auto_verify_at) WHERE (((status)::text = 'completed'::text) AND (auto_verify_at IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_service_jobs_consumable ON public.service_jobs USING btree (consumable_id, scheduled_date, status);
CREATE INDEX IF NOT EXISTS idx_service_jobs_cust_active ON public.service_jobs USING btree (customer_id) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_customer_status ON public.service_jobs USING btree (customer_id, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_entitlement ON public.service_jobs USING btree (entitlement_account_id) WHERE (entitlement_account_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_loc_id ON public.service_jobs USING btree (location_id) WHERE (location_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_package_id ON public.service_jobs USING btree (package_id) WHERE (package_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_payment_status ON public.service_jobs USING btree (payment_status);
CREATE INDEX IF NOT EXISTS idx_service_jobs_scheduled_date_status ON public.service_jobs USING btree (scheduled_date, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_scheduled_time ON public.service_jobs USING btree (scheduled_date, scheduled_time) WHERE (scheduled_time IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_sequence_order ON public.service_jobs USING btree (scheduled_date, sequence_order) WHERE (sequence_order IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_service_id ON public.service_jobs USING btree (service_id);
CREATE INDEX IF NOT EXISTS idx_service_jobs_staff_status ON public.service_jobs USING btree (assigned_staff_id, status) WHERE (assigned_staff_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_jobs_status ON public.service_jobs USING btree (status);
CREATE INDEX IF NOT EXISTS idx_service_jobs_status_cancelled ON public.service_jobs USING btree (status, cancelled_at) WHERE ((status)::text = 'cancelled'::text);
CREATE INDEX IF NOT EXISTS idx_service_jobs_status_date ON public.service_jobs USING btree (status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_locations_customer ON public.service_locations USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_service_locations_customer_multi ON public.service_locations USING btree (customer_id, is_primary, deleted_at);
CREATE INDEX IF NOT EXISTS idx_logs_date ON public.service_logs USING btree (service_date);
CREATE INDEX IF NOT EXISTS idx_logs_staff_date ON public.service_logs USING btree (staff_id, service_date);
CREATE INDEX IF NOT EXISTS idx_service_logs_admin_updated_at ON public.service_logs USING btree (admin_updated_at) WHERE (admin_updated_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_logs_car_not_present ON public.service_logs USING btree (car_not_present) WHERE (car_not_present = true);
CREATE INDEX IF NOT EXISTS idx_service_logs_staff_sub_date ON public.service_logs USING btree (staff_id, service_date) WHERE (subscription_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_logs_status_date ON public.service_logs USING btree (status, service_date);
CREATE INDEX IF NOT EXISTS idx_service_logs_sub_date ON public.service_logs USING btree (subscription_id, service_date) WHERE (subscription_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_service_logs_tag ON public.service_logs USING btree (tag) WHERE (tag IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_logs_daily_vehicle ON public.service_logs USING btree (subscription_id, vehicle_id, service_date) WHERE ((subscription_id IS NOT NULL) AND (vehicle_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_service_logs_job_once ON public.service_logs USING btree (job_id) WHERE (job_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_services_category_status ON public.services USING btree (service_category_id, status);
CREATE INDEX IF NOT EXISTS idx_services_model ON public.services USING btree (service_model);
CREATE INDEX IF NOT EXISTS idx_slot_res_lookup ON public.slot_reservations USING btree (city_id, slot_date, status);
CREATE INDEX IF NOT EXISTS idx_solar_inspections_contract_asset ON public.solar_inspection_records USING btree (contract_id, asset_id, inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_solar_customer ON public.solar_installations USING btree (customer_id) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_staff_active ON public.staff USING btree (is_active) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_staff_designation ON public.staff USING btree (designation_id);
CREATE INDEX IF NOT EXISTS idx_staff_email ON public.staff USING btree (email) WHERE ((deleted_at IS NULL) AND (email IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_staff_reports_to ON public.staff USING btree (reports_to_id);
CREATE INDEX IF NOT EXISTS idx_staff_status ON public.staff USING btree (status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_staff_team_name ON public.staff USING btree (team_name);
CREATE INDEX IF NOT EXISTS idx_staff_work_type ON public.staff USING btree (work_type);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_bu_code_active ON public.staff USING btree (business_unit_id, upper((staff_code)::text)) WHERE ((deleted_at IS NULL) AND (business_unit_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_phone ON public.staff USING btree (phone) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_assign_staff_active ON public.staff_assignments USING btree (staff_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_job_assignment ON public.staff_assignments USING btree (job_id) WHERE ((is_active = true) AND (job_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_sub_assignment ON public.staff_assignments USING btree (subscription_id) WHERE ((is_active = true) AND (subscription_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_staff_attendance_locations_active ON public.staff_attendance_locations USING btree (is_active, applies_to_checkout, applies_to_checkin);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_logs_date ON public.staff_attendance_logs USING btree (attendance_date DESC, staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_attendance_logs_geofence ON public.staff_attendance_logs USING btree (checkout_geofence_status, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_cap_overrides_staff ON public.staff_capability_overrides USING btree (staff_id, is_active);
CREATE INDEX IF NOT EXISTS idx_staff_comp_lookup ON public.staff_compensation_configs USING btree (business_unit_id, staff_id, effective_from DESC, is_active);
CREATE INDEX IF NOT EXISTS idx_designations_active ON public.staff_designations USING btree (is_active);
CREATE INDEX IF NOT EXISTS idx_designations_level ON public.staff_designations USING btree (hierarchy_level);
CREATE INDEX IF NOT EXISTS idx_staff_emp_audit_staff ON public.staff_employment_audit_events USING btree (staff_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_emp_bu_city ON public.staff_employment_periods USING btree (business_unit_id, city_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_employment_current ON public.staff_employment_periods USING btree (staff_id) WHERE (is_current = true);
CREATE INDEX IF NOT EXISTS idx_staff_kyc_staff ON public.staff_kyc_documents USING btree (staff_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_pings_staff_status ON public.staff_location_pings USING btree (staff_id, status) WHERE ((status)::text = 'pending'::text);
CREATE INDEX IF NOT EXISTS idx_staff_loc_captured ON public.staff_locations USING btree (captured_at);
CREATE INDEX IF NOT EXISTS idx_staff_loc_staff_captured ON public.staff_locations USING btree (staff_id, captured_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_loc_client_event ON public.staff_locations USING btree (staff_id, client_event_id) WHERE (client_event_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_staff_op_assign_date_zone ON public.staff_operational_assignments USING btree (assignment_date, business_unit_id, city_id, zone_id);
CREATE INDEX IF NOT EXISTS idx_route_order ON public.staff_route_sequences USING btree (staff_id, sequence_order);
CREATE UNIQUE INDEX IF NOT EXISTS uq_route_job_stop ON public.staff_route_sequences USING btree (staff_id, job_id) WHERE (job_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS uq_route_sub_veh_stop ON public.staff_route_sequences USING btree (staff_id, subscription_id, COALESCE(subscription_vehicle_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (subscription_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_staff_capabilities_category ON public.staff_service_capabilities USING btree (service_category_id);
CREATE INDEX IF NOT EXISTS idx_staff_capabilities_staff ON public.staff_service_capabilities USING btree (staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_stop_active ON public.staff_stoppages USING btree (staff_id, is_active) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_staff_stop_staff_date ON public.staff_stoppages USING btree (staff_id, stoppage_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_trk_events_active ON public.staff_tracking_events USING btree (staff_id, event_type, is_active) WHERE (is_active = true);
CREATE INDEX IF NOT EXISTS idx_staff_trk_events_date ON public.staff_tracking_events USING btree (event_date DESC, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_weekly_off_lookup ON public.staff_weekly_off_schedules USING btree (staff_id, effective_from DESC);
CREATE INDEX IF NOT EXISTS idx_sub_veh_loc_id ON public.subscription_vehicles USING btree (location_id) WHERE (location_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sub_veh_sub_veh ON public.subscription_vehicles USING btree (subscription_id, vehicle_id);
CREATE INDEX IF NOT EXISTS idx_sub_veh_vehicle ON public.subscription_vehicles USING btree (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_sub_customer ON public.subscriptions USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_sub_status ON public.subscriptions USING btree (status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_subscriptions_category_status ON public.subscriptions USING btree (service_category_id, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer_status ON public.subscriptions USING btree (customer_id, status) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status_end_date ON public.subscriptions USING btree (status, end_date) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status_stopped ON public.subscriptions USING btree (status, stopped_at) WHERE ((status)::text = 'stopped'::text);
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_hybrid_membership ON public.subscriptions USING btree (hybrid_membership_id) WHERE (hybrid_membership_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_vehicles_car_color ON public.vehicles USING btree (car_color) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_vehicles_car_make ON public.vehicles USING btree (car_make) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_vehicles_customer ON public.vehicles USING btree (customer_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_location ON public.vehicles USING btree (location_id) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_vehicles_reg ON public.vehicles USING btree (registration_no);
CREATE INDEX IF NOT EXISTS idx_zones_city ON public.zones USING btree (city_id) WHERE (is_active = true);

-- Views
CREATE OR REPLACE VIEW public."v_payments_effective" AS
 SELECT p.id,
    p.business_unit_id,
    bu.code AS business_unit_code,
    bu.name AS business_unit_name,
    p.receipt_number,
    p.customer_id,
    c.name AS customer_name,
    c.phone AS customer_phone,
    p.booking_id,
    p.currency_code,
    p.amount,
    p.payment_mode,
    p.receiving_account_id AS original_receiving_account_id,
    COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id) AS effective_receiving_account_id,
    ra_eff.name AS effective_receiving_account_name,
    ra_eff.account_type AS effective_account_type,
    p.payment_date AS original_payment_date,
    COALESCE(date_corr.effective_payment_date, p.payment_date) AS effective_payment_date,
    p.reference_no,
    p.verification_status,
    p.collected_by_staff_id,
    p.recorded_by,
    p.recorded_at,
    p.notes,
    (COALESCE(alloc.allocated_total, (0)::numeric))::numeric(12,2) AS allocated_amount,
        CASE
            WHEN ((p.verification_status)::text = 'confirmed'::text) THEN (GREATEST((0)::numeric, (p.amount - COALESCE(alloc.allocated_total, (0)::numeric))))::numeric(12,2)
            ELSE (0)::numeric(12,2)
        END AS unallocated_credit_amount
   FROM ((((((payments p
     JOIN business_units bu ON ((p.business_unit_id = bu.id)))
     JOIN customers c ON ((p.customer_id = c.id)))
     LEFT JOIN LATERAL ( SELECT payment_correction_events.effective_receiving_account_id
           FROM payment_correction_events
          WHERE ((payment_correction_events.payment_id = p.id) AND ((payment_correction_events.event_type)::text = 'account_reclassification'::text) AND (payment_correction_events.effective_receiving_account_id IS NOT NULL))
          ORDER BY payment_correction_events.created_at DESC
         LIMIT 1) acct_corr ON (true))
     LEFT JOIN LATERAL ( SELECT payment_correction_events.effective_payment_date
           FROM payment_correction_events
          WHERE ((payment_correction_events.payment_id = p.id) AND ((payment_correction_events.event_type)::text = 'date_correction'::text) AND (payment_correction_events.effective_payment_date IS NOT NULL))
          ORDER BY payment_correction_events.created_at DESC
         LIMIT 1) date_corr ON (true))
     JOIN receiving_accounts ra_eff ON ((ra_eff.id = COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id))))
     LEFT JOIN LATERAL ( SELECT sum(pa.allocated_amount) AS allocated_total
           FROM payment_allocations pa
          WHERE ((pa.payment_id = p.id) AND ((pa.status)::text = 'active'::text))) alloc ON (true));

-- Custom Functions & Immutability/Validation Triggers (Baseline 066)
CREATE OR REPLACE FUNCTION public.fn_prevent_append_only_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    RAISE EXCEPTION 'Table % is append-only: % is forbidden', TG_TABLE_NAME, TG_OP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_prevent_payments_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'payments table is immutable: DELETE is forbidden';
    END IF;
    IF OLD.id IS DISTINCT FROM NEW.id
       OR OLD.business_unit_id IS DISTINCT FROM NEW.business_unit_id
       OR OLD.receipt_number IS DISTINCT FROM NEW.receipt_number
       OR OLD.customer_id IS DISTINCT FROM NEW.customer_id
       OR OLD.booking_id IS DISTINCT FROM NEW.booking_id
       OR OLD.currency_code IS DISTINCT FROM NEW.currency_code
       OR OLD.amount IS DISTINCT FROM NEW.amount
       OR OLD.payment_mode IS DISTINCT FROM NEW.payment_mode
       OR OLD.receiving_account_id IS DISTINCT FROM NEW.receiving_account_id
       OR OLD.payment_date IS DISTINCT FROM NEW.payment_date
       OR OLD.reference_no IS DISTINCT FROM NEW.reference_no
       OR OLD.collected_by_staff_id IS DISTINCT FROM NEW.collected_by_staff_id
       OR OLD.recorded_by IS DISTINCT FROM NEW.recorded_by
       OR OLD.recorded_at IS DISTINCT FROM NEW.recorded_at THEN
        RAISE EXCEPTION 'payments original facts are immutable; use payment_correction_events';
    END IF;
    IF OLD.verification_status IS DISTINCT FROM NEW.verification_status THEN
        IF NOT (
            (OLD.verification_status = 'pending_verification' AND NEW.verification_status IN ('confirmed', 'rejected'))
            OR (OLD.verification_status = 'confirmed' AND NEW.verification_status = 'reversed')
        ) THEN
            RAISE EXCEPTION 'Invalid payment verification_status transition: % -> %', OLD.verification_status, NEW.verification_status;
        END IF;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_entitlement_ledger_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    RAISE EXCEPTION 'entitlement_ledger is append-only and immutable';
END;
$function$;

CREATE OR REPLACE FUNCTION public.prevent_purchase_snapshot_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'purchase_snapshots cannot be deleted; commercial history is immutable';
    END IF;
    IF OLD.package_id IS DISTINCT FROM NEW.package_id
       OR OLD.package_version IS DISTINCT FROM NEW.package_version
       OR OLD.package_code IS DISTINCT FROM NEW.package_code
       OR OLD.package_name IS DISTINCT FROM NEW.package_name
       OR OLD.service_definitions IS DISTINCT FROM NEW.service_definitions
       OR OLD.addon_definitions IS DISTINCT FROM NEW.addon_definitions
       OR OLD.quantities IS DISTINCT FROM NEW.quantities
       OR OLD.frequencies IS DISTINCT FROM NEW.frequencies
       OR OLD.validity IS DISTINCT FROM NEW.validity
       OR OLD.base_price IS DISTINCT FROM NEW.base_price
       OR OLD.discount_amount IS DISTINCT FROM NEW.discount_amount
       OR OLD.final_price IS DISTINCT FROM NEW.final_price
       OR OLD.terms IS DISTINCT FROM NEW.terms THEN
        RAISE EXCEPTION 'purchase_snapshots terms and pricing are immutable after purchase';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_protect_audit_logs()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    RAISE EXCEPTION 'Security Violation: audit_logs entries are immutable and cannot be updated or deleted.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_protect_staff_assignments()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Security Violation: staff_assignments history is immutable and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.id <> OLD.id OR
           NEW.staff_id <> OLD.staff_id OR
           NEW.subscription_id IS DISTINCT FROM OLD.subscription_id OR
           NEW.job_id IS DISTINCT FROM OLD.job_id OR
           NEW.assigned_at <> OLD.assigned_at OR
           NEW.assigned_by <> OLD.assigned_by OR
           NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'Security Violation: Assignment identity and provenance fields are strictly immutable.';
        END IF;

        IF OLD.is_active = FALSE AND NEW.is_active = TRUE THEN
            RAISE EXCEPTION 'Security Violation: Reactivating a deactivated assignment is prohibited. Create a new assignment.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS prevent_audit_logs_mutation ON public.audit_logs;
CREATE TRIGGER prevent_audit_logs_mutation BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.trg_protect_audit_logs();
DROP TRIGGER IF EXISTS trg_immutable_entitlement_ledger ON public.entitlement_ledger;
CREATE TRIGGER trg_immutable_entitlement_ledger BEFORE DELETE OR UPDATE ON public.entitlement_ledger FOR EACH ROW EXECUTE FUNCTION public.prevent_entitlement_ledger_mutation();
DROP TRIGGER IF EXISTS trg_validate_payment_allocation ON public.payment_allocations;
CREATE TRIGGER trg_validate_payment_allocation BEFORE INSERT OR UPDATE ON public.payment_allocations FOR EACH ROW EXECUTE FUNCTION public.fn_validate_payment_allocation();
DROP TRIGGER IF EXISTS prevent_pce_mutation ON public.payment_correction_events;
CREATE TRIGGER prevent_pce_mutation BEFORE DELETE OR UPDATE ON public.payment_correction_events FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();
DROP TRIGGER IF EXISTS prevent_pve_mutation ON public.payment_verification_events;
CREATE TRIGGER prevent_pve_mutation BEFORE DELETE OR UPDATE ON public.payment_verification_events FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();
DROP TRIGGER IF EXISTS prevent_payments_mutation ON public.payments;
CREATE TRIGGER prevent_payments_mutation BEFORE DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_payments_mutation();
DROP TRIGGER IF EXISTS trg_immutable_purchase_snapshot ON public.purchase_snapshots;
CREATE TRIGGER trg_immutable_purchase_snapshot BEFORE DELETE OR UPDATE ON public.purchase_snapshots FOR EACH ROW EXECUTE FUNCTION public.prevent_purchase_snapshot_mutation();
DROP TRIGGER IF EXISTS trg_staff_assignments_immutability ON public.staff_assignments;
CREATE TRIGGER trg_staff_assignments_immutability BEFORE DELETE OR UPDATE ON public.staff_assignments FOR EACH ROW EXECUTE FUNCTION public.trg_protect_staff_assignments();
