-- =============================================================================
-- Migration: 0001_init_postgis
-- Target: PostgreSQL 16 + PostGIS 3.4 (Zero-Data-Loss Initial Schema)
-- Matches: apps/api/prisma/schema.prisma
-- =============================================================================

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- Extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- =============================================================================
-- Domain Enums
-- =============================================================================

CREATE TYPE "user_role" AS ENUM ('CUSTOMER', 'DRIVER', 'ADMIN');
CREATE TYPE "user_account_status" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');
CREATE TYPE "driver_status" AS ENUM ('ACTIVE', 'OFF_DUTY', 'SUSPENDED', 'ARCHIVED');
CREATE TYPE "vehicle_status" AS ENUM ('ACTIVE', 'MAINTENANCE', 'ARCHIVED');
CREATE TYPE "booking_type" AS ENUM ('SEAT', 'FULL_VEHICLE');
CREATE TYPE "trip_kind" AS ENUM ('FIXED_ROUTE', 'FLEXIBLE_TRIP');
CREATE TYPE "booking_status" AS ENUM (
    'PENDING',
    'AWAITING_APPROVAL',
    'CONFIRMED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
    'EXPIRED',
    'REJECTED'
);
CREATE TYPE "payment_method" AS ENUM ('CASH', 'ONLINE');
CREATE TYPE "payment_status" AS ENUM (
    'UNPAID',
    'PENDING',
    'PAID',
    'FAILED',
    'PARTIALLY_REFUNDED',
    'REFUNDED'
);
CREATE TYPE "trip_status" AS ENUM (
    'SCHEDULED',
    'ACCEPTING_REQUESTS',
    'DRIVER_ASSIGNED',
    'READY',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED'
);
CREATE TYPE "trip_request_status" AS ENUM (
    'OPEN',
    'ACCEPTED',
    'REJECTED',
    'EXPIRED',
    'CANCELLED'
);
CREATE TYPE "location_freshness" AS ENUM ('LIVE', 'STALE', 'OFFLINE', 'UNKNOWN');
CREATE TYPE "gps_source" AS ENUM ('ITRACK_WEBHOOK', 'ITRACK_POLL', 'MOCK_DEV');
CREATE TYPE "notification_type" AS ENUM (
    'BOOKING_REQUESTED',
    'BOOKING_CONFIRMED',
    'BOOKING_REJECTED',
    'DRIVER_ACCEPTED',
    'TRIP_RESCHEDULED',
    'TRIP_STARTED',
    'TRIP_APPROACHING',
    'BOOKING_CANCELLED',
    'PAYMENT_SUCCEEDED',
    'PAYMENT_FAILED',
    'PAYMENT_EXPIRED'
);
CREATE TYPE "notification_channel" AS ENUM ('IN_APP', 'EMAIL', 'WHATSAPP', 'PUSH');
CREATE TYPE "notification_delivery_status" AS ENUM ('PENDING', 'SENT', 'FAILED');
CREATE TYPE "refund_status" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED');

-- =============================================================================
-- Tables (28 Domain Entities)
-- =============================================================================

CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(255),
    "phone" VARCHAR(32) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "primary_role" "user_role" NOT NULL DEFAULT 'CUSTOMER',
    "status" "user_account_status" NOT NULL DEFAULT 'ACTIVE',
    "preferred_locale" VARCHAR(10) NOT NULL DEFAULT 'ar',
    "email_verified_at" TIMESTAMPTZ(6),
    "phone_verified_at" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "refresh_token_hash" VARCHAR(255) NOT NULL,
    "token_family_id" UUID NOT NULL,
    "user_agent" VARCHAR(512),
    "ip_address" VARCHAR(64),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "replaced_by_session_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(64) NOT NULL,
    "base_role" "user_role" NOT NULL,
    "name_ar" VARCHAR(120) NOT NULL,
    "name_en" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "permissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(120) NOT NULL,
    "resource" VARCHAR(64) NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "role_permissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "granted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "assigned_by_user_id" UUID,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "drivers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "license_number" VARCHAR(64) NOT NULL,
    "license_expiry_at" TIMESTAMPTZ(6) NOT NULL,
    "national_id_last4" VARCHAR(4),
    "status" "driver_status" NOT NULL DEFAULT 'OFF_DUTY',
    "is_available_for_flexible" BOOLEAN NOT NULL DEFAULT true,
    "notes" VARCHAR(500),
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "plate_number" VARCHAR(32) NOT NULL,
    "fleet_code" VARCHAR(32) NOT NULL,
    "make" VARCHAR(80) NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "model_year" INTEGER,
    "color" VARCHAR(40),
    "vehicle_type" VARCHAR(40) NOT NULL,
    "seat_capacity" INTEGER NOT NULL,
    "status" "vehicle_status" NOT NULL DEFAULT 'ACTIVE',
    "last_latitude" DOUBLE PRECISION,
    "last_longitude" DOUBLE PRECISION,
    "last_point" geography(Point, 4326),
    "last_speed_kmh" DOUBLE PRECISION,
    "last_heading_deg" DOUBLE PRECISION,
    "last_gps_recorded_at" TIMESTAMPTZ(6),
    "last_gps_received_at" TIMESTAMPTZ(6),
    "location_freshness" "location_freshness" NOT NULL DEFAULT 'UNKNOWN',
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vehicles_seat_capacity_pos_chk" CHECK ("seat_capacity" > 0),
    CONSTRAINT "vehicles_lat_lng_bounds_chk" CHECK (
        ("last_latitude" IS NULL AND "last_longitude" IS NULL)
        OR (
            "last_latitude" BETWEEN -90 AND 90
            AND "last_longitude" BETWEEN -180 AND 180
            AND NOT ("last_latitude" = 0 AND "last_longitude" = 0)
        )
    ),
    CONSTRAINT "vehicles_speed_non_neg_chk" CHECK ("last_speed_kmh" IS NULL OR "last_speed_kmh" >= 0)
);

CREATE TABLE "vehicle_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "assigned_by_user_id" UUID,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMPTZ(6),
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "notes" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "vehicle_assignments_active_dates_chk" CHECK (
        ("unassigned_at" IS NULL OR "unassigned_at" >= "assigned_at")
        AND ("is_current" = false OR "unassigned_at" IS NULL)
    )
);

CREATE TABLE "gps_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "provider_key" VARCHAR(40) NOT NULL,
    "external_device_id" VARCHAR(128) NOT NULL,
    "imei" VARCHAR(32),
    "label" VARCHAR(120),
    "vehicle_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMPTZ(6),
    "last_freshness" "location_freshness" NOT NULL DEFAULT 'UNKNOWN',
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "gps_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "gps_positions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "vehicle_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "point" geography(Point, 4326) NOT NULL,
    "speed_kmh" DOUBLE PRECISION,
    "heading_deg" DOUBLE PRECISION,
    "source" "gps_source" NOT NULL,
    "freshness_at_ingest" "location_freshness" NOT NULL,
    "is_spike_flagged" BOOLEAN NOT NULL DEFAULT false,
    "raw_payload_hash" VARCHAR(128),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gps_positions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gps_positions_coords_valid_chk" CHECK (
        "latitude" >= -90 AND "latitude" <= 90
        AND "longitude" >= -180 AND "longitude" <= 180
        AND NOT ("latitude" = 0 AND "longitude" = 0)
    ),
    CONSTRAINT "gps_positions_speed_non_neg_chk" CHECK ("speed_kmh" IS NULL OR "speed_kmh" >= 0)
);

CREATE TABLE "gps_provider_outages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "provider_key" VARCHAR(40) NOT NULL,
    "error_code" VARCHAR(64) NOT NULL,
    "circuit_state" VARCHAR(20) NOT NULL,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 1,
    "message" VARCHAR(500) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gps_provider_outages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(40) NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "name_en" VARCHAR(160),
    "origin_name_ar" VARCHAR(160) NOT NULL,
    "origin_lat" DOUBLE PRECISION NOT NULL,
    "origin_lng" DOUBLE PRECISION NOT NULL,
    "origin_point" geography(Point, 4326) NOT NULL,
    "destination_name_ar" VARCHAR(160) NOT NULL,
    "destination_lat" DOUBLE PRECISION NOT NULL,
    "destination_lng" DOUBLE PRECISION NOT NULL,
    "destination_point" geography(Point, 4326) NOT NULL,
    "route_geometry" geography(LineString, 4326),
    "encoded_polyline" TEXT,
    "estimated_distance_meters" INTEGER,
    "estimated_duration_minutes" INTEGER,
    "seat_price" DECIMAL(12,2) NOT NULL,
    "full_vehicle_price" DECIMAL(12,2) NOT NULL,
    "default_seat_capacity" INTEGER NOT NULL,
    "schedule_days" INTEGER[],
    "departure_times" TEXT[],
    "default_vehicle_id" UUID,
    "default_driver_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "routes_default_seat_capacity_pos_chk" CHECK ("default_seat_capacity" > 0),
    CONSTRAINT "routes_seat_price_non_neg_chk" CHECK ("seat_price" >= 0),
    CONSTRAINT "routes_full_vehicle_price_non_neg_chk" CHECK ("full_vehicle_price" >= 0)
);

CREATE TABLE "route_stops" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "route_id" UUID NOT NULL,
    "stop_order" INTEGER NOT NULL,
    "name_ar" VARCHAR(160) NOT NULL,
    "name_en" VARCHAR(160),
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "point" geography(Point, 4326) NOT NULL,
    "estimated_offset_minutes" INTEGER NOT NULL DEFAULT 0,
    "pickup_allowed" BOOLEAN NOT NULL DEFAULT true,
    "dropoff_allowed" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "route_stops_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "route_stops_order_pos_chk" CHECK ("stop_order" > 0)
);

CREATE TABLE "trips" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "trip_kind" "trip_kind" NOT NULL,
    "status" "trip_status" NOT NULL DEFAULT 'SCHEDULED',
    "route_id" UUID,
    "vehicle_id" UUID,
    "driver_id" UUID,
    "origin_name_ar" VARCHAR(160) NOT NULL,
    "origin_lat" DOUBLE PRECISION NOT NULL,
    "origin_lng" DOUBLE PRECISION NOT NULL,
    "origin_point" geography(Point, 4326) NOT NULL,
    "destination_name_ar" VARCHAR(160) NOT NULL,
    "destination_lat" DOUBLE PRECISION NOT NULL,
    "destination_lng" DOUBLE PRECISION NOT NULL,
    "destination_point" geography(Point, 4326) NOT NULL,
    "scheduled_departure_at" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_arrival_at" TIMESTAMPTZ(6),
    "actual_departure_at" TIMESTAMPTZ(6),
    "actual_arrival_at" TIMESTAMPTZ(6),
    "total_seat_capacity" INTEGER NOT NULL,
    "booked_seats_count" INTEGER NOT NULL DEFAULT 0,
    "seat_price" DECIMAL(12,2) NOT NULL,
    "full_vehicle_price" DECIMAL(12,2) NOT NULL,
    "allow_seat_booking" BOOLEAN NOT NULL DEFAULT true,
    "allow_full_vehicle_booking" BOOLEAN NOT NULL DEFAULT true,
    "cancellation_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trips_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "trips_total_seat_capacity_pos_chk" CHECK ("total_seat_capacity" > 0),
    CONSTRAINT "trips_booked_seats_bounds_chk" CHECK ("booked_seats_count" >= 0 AND "booked_seats_count" <= "total_seat_capacity"),
    CONSTRAINT "trips_seat_price_non_neg_chk" CHECK ("seat_price" >= 0),
    CONSTRAINT "trips_full_vehicle_price_non_neg_chk" CHECK ("full_vehicle_price" >= 0)
);

CREATE TABLE "trip_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "booking_type" "booking_type" NOT NULL,
    "seat_count" INTEGER NOT NULL DEFAULT 1,
    "status" "trip_request_status" NOT NULL DEFAULT 'OPEN',
    "pickup_address" VARCHAR(300) NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "pickup_point" geography(Point, 4326) NOT NULL,
    "destination_address" VARCHAR(300) NOT NULL,
    "destination_lat" DOUBLE PRECISION NOT NULL,
    "destination_lng" DOUBLE PRECISION NOT NULL,
    "destination_point" geography(Point, 4326) NOT NULL,
    "requested_pickup_at" TIMESTAMPTZ(6) NOT NULL,
    "preferred_payment_method" "payment_method" NOT NULL DEFAULT 'CASH',
    "quoted_price" DECIMAL(12,2) NOT NULL,
    "notes" VARCHAR(500),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_by_driver_id" UUID,
    "reviewed_by_user_id" UUID,
    "accepted_at" TIMESTAMPTZ(6),
    "rejection_reason" VARCHAR(500),
    "trip_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "trip_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "trip_requests_seat_count_pos_chk" CHECK ("seat_count" > 0),
    CONSTRAINT "trip_requests_quoted_price_non_neg_chk" CHECK ("quoted_price" >= 0)
);

CREATE TABLE "bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_code" VARCHAR(32) NOT NULL,
    "customer_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "trip_request_id" UUID,
    "booking_type" "booking_type" NOT NULL,
    "status" "booking_status" NOT NULL DEFAULT 'PENDING',
    "payment_method" "payment_method" NOT NULL,
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "seat_count" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "pickup_stop_id" UUID,
    "dropoff_stop_id" UUID,
    "pickup_address" VARCHAR(300),
    "dropoff_address" VARCHAR(300),
    "notes" VARCHAR(500),
    "hold_expires_at" TIMESTAMPTZ(6),
    "confirmed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_user_id" UUID,
    "cancellation_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bookings_seat_count_pos_chk" CHECK ("seat_count" > 0),
    CONSTRAINT "bookings_unit_price_non_neg_chk" CHECK ("unit_price" >= 0),
    CONSTRAINT "bookings_total_amount_non_neg_chk" CHECK ("total_amount" >= 0)
);

CREATE TABLE "booking_status_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "from_status" "booking_status",
    "to_status" "booking_status" NOT NULL,
    "changed_by_user_id" UUID,
    "actor_role" "user_role",
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_status_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "booking_seats" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_seats_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_seats_seat_number_pos_chk" CHECK ("seat_number" > 0)
);

CREATE TABLE "booking_vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "vehicle_id" UUID,
    "reserved_from" TIMESTAMPTZ(6) NOT NULL,
    "reserved_to" TIMESTAMPTZ(6) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_vehicles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_vehicles_reserved_range_chk" CHECK ("reserved_to" > "reserved_from"),
    CONSTRAINT "booking_vehicles_active_vehicle_range_excl" EXCLUDE USING gist (
        "vehicle_id" WITH =,
        tstzrange("reserved_from", "reserved_to", '[)') WITH &&
    ) WHERE ("is_active" = true)
);

CREATE TABLE "pricing_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name_ar" VARCHAR(160) NOT NULL,
    "name_en" VARCHAR(160),
    "trip_kind" "trip_kind" NOT NULL,
    "route_id" UUID,
    "vehicle_type" VARCHAR(40),
    "base_fare" DECIMAL(12,2) NOT NULL,
    "per_km_rate" DECIMAL(12,2) NOT NULL,
    "minimum_fare" DECIMAL(12,2) NOT NULL,
    "full_vehicle_multiplier" DECIMAL(6,4) NOT NULL DEFAULT 1,
    "peak_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 1,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pricing_rules_base_fare_non_neg_chk" CHECK ("base_fare" >= 0),
    CONSTRAINT "pricing_rules_per_km_rate_non_neg_chk" CHECK ("per_km_rate" >= 0),
    CONSTRAINT "pricing_rules_minimum_fare_non_neg_chk" CHECK ("minimum_fare" >= 0),
    CONSTRAINT "pricing_rules_full_vehicle_mult_pos_chk" CHECK ("full_vehicle_multiplier" > 0),
    CONSTRAINT "pricing_rules_peak_mult_pos_chk" CHECK ("peak_multiplier" > 0)
);

CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "merchant_order_id" VARCHAR(80) NOT NULL,
    "method" "payment_method" NOT NULL,
    "provider_key" VARCHAR(40) NOT NULL,
    "provider_reference" VARCHAR(128),
    "status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "amount" DECIMAL(12,2) NOT NULL,
    "refunded_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "collected_by_user_id" UUID,
    "collected_at" TIMESTAMPTZ(6),
    "receipt_reference" VARCHAR(120),
    "expires_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payments_amount_non_neg_chk" CHECK ("amount" >= 0),
    CONSTRAINT "payments_refunded_bounds_chk" CHECK ("refunded_amount" >= 0 AND "refunded_amount" <= "amount")
);

CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "provider_key" VARCHAR(40) NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "provider_transaction_id" VARCHAR(128),
    "delivery_id" VARCHAR(128),
    "status" "payment_status" NOT NULL,
    "raw_provider_status" VARCHAR(64),
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "signature_verified" BOOLEAN NOT NULL DEFAULT false,
    "event_timestamp" TIMESTAMPTZ(6),
    "raw_payload" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_transactions_amount_non_neg_chk" CHECK ("amount" >= 0)
);

CREATE TABLE "refunds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "requested_by_user_id" UUID,
    "refund_reference" VARCHAR(128),
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EGP',
    "status" "refund_status" NOT NULL DEFAULT 'PENDING',
    "reason" VARCHAR(500) NOT NULL,
    "failure_reason" VARCHAR(500),
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refunds_amount_pos_chk" CHECK ("amount" > 0)
);

CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" "notification_type" NOT NULL,
    "channel" "notification_channel" NOT NULL DEFAULT 'IN_APP',
    "delivery_status" "notification_delivery_status" NOT NULL DEFAULT 'PENDING',
    "title_ar" VARCHAR(200) NOT NULL,
    "body_ar" TEXT NOT NULL,
    "entity_type" VARCHAR(64),
    "entity_id" UUID,
    "payload" JSONB,
    "read_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "failure_reason" VARCHAR(500),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_user_id" UUID,
    "actor_role" "user_role",
    "action" VARCHAR(120) NOT NULL,
    "entity_type" VARCHAR(80) NOT NULL,
    "entity_id" VARCHAR(120),
    "before_state" JSONB,
    "after_state" JSONB,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "trace_id" VARCHAR(128),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "system_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "description" VARCHAR(500),
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "idempotency_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "endpoint" VARCHAR(160) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "response_status" INTEGER,
    "response_body" JSONB,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- =============================================================================
-- Standard Indexes & Unique Indexes
-- =============================================================================

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");
CREATE INDEX "users_status_primary_role_idx" ON "users"("status", "primary_role");

CREATE UNIQUE INDEX "user_sessions_refresh_token_hash_key" ON "user_sessions"("refresh_token_hash");
CREATE INDEX "user_sessions_user_active_idx" ON "user_sessions"("user_id", "revoked_at", "expires_at");
CREATE INDEX "user_sessions_family_idx" ON "user_sessions"("token_family_id");

CREATE UNIQUE INDEX "roles_key_key" ON "roles"("key");

CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");
CREATE INDEX "permissions_resource_action_idx" ON "permissions"("resource", "action");

CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");
CREATE UNIQUE INDEX "role_permissions_role_permission_uniq" ON "role_permissions"("role_id", "permission_id");

CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");
CREATE UNIQUE INDEX "user_roles_user_id_role_id_uniq" ON "user_roles"("user_id", "role_id");

CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");
CREATE UNIQUE INDEX "drivers_license_number_key" ON "drivers"("license_number");
CREATE INDEX "drivers_status_flexible_idx" ON "drivers"("status", "is_available_for_flexible");

CREATE UNIQUE INDEX "vehicles_plate_number_key" ON "vehicles"("plate_number");
CREATE UNIQUE INDEX "vehicles_fleet_code_key" ON "vehicles"("fleet_code");
CREATE INDEX "vehicles_status_freshness_idx" ON "vehicles"("status", "location_freshness");
CREATE INDEX "vehicles_last_gps_recorded_at_idx" ON "vehicles"("last_gps_recorded_at");

CREATE INDEX "vehicle_assignments_vehicle_current_idx" ON "vehicle_assignments"("vehicle_id", "is_current");
CREATE INDEX "vehicle_assignments_driver_current_idx" ON "vehicle_assignments"("driver_id", "is_current");

CREATE UNIQUE INDEX "gps_devices_imei_key" ON "gps_devices"("imei");
CREATE UNIQUE INDEX "gps_devices_vehicle_id_key" ON "gps_devices"("vehicle_id");
CREATE INDEX "gps_devices_active_freshness_idx" ON "gps_devices"("is_active", "last_freshness");
CREATE UNIQUE INDEX "gps_devices_provider_external_uniq" ON "gps_devices"("provider_key", "external_device_id");

CREATE INDEX "gps_positions_vehicle_recorded_idx" ON "gps_positions"("vehicle_id", "recorded_at" DESC);
CREATE INDEX "gps_positions_device_recorded_idx" ON "gps_positions"("device_id", "recorded_at" DESC);
CREATE INDEX "gps_positions_received_at_idx" ON "gps_positions"("received_at");

CREATE INDEX "gps_outages_provider_open_idx" ON "gps_provider_outages"("provider_key", "resolved_at", "started_at" DESC);

CREATE UNIQUE INDEX "routes_code_key" ON "routes"("code");
CREATE INDEX "routes_is_active_idx" ON "routes"("is_active");

CREATE INDEX "route_stops_route_id_idx" ON "route_stops"("route_id");
CREATE UNIQUE INDEX "route_stops_route_order_uniq" ON "route_stops"("route_id", "stop_order");

CREATE INDEX "trips_status_departure_idx" ON "trips"("status", "scheduled_departure_at");
CREATE INDEX "trips_driver_status_idx" ON "trips"("driver_id", "status");
CREATE INDEX "trips_vehicle_status_idx" ON "trips"("vehicle_id", "status");
CREATE INDEX "trips_kind_status_idx" ON "trips"("trip_kind", "status");
CREATE UNIQUE INDEX "trips_route_scheduled_departure_uniq" ON "trips"("route_id", "scheduled_departure_at");

CREATE UNIQUE INDEX "trip_requests_trip_id_key" ON "trip_requests"("trip_id");
CREATE INDEX "trip_requests_status_expires_idx" ON "trip_requests"("status", "expires_at");
CREATE INDEX "trip_requests_customer_created_idx" ON "trip_requests"("customer_id", "created_at" DESC);

CREATE UNIQUE INDEX "bookings_booking_code_key" ON "bookings"("booking_code");
CREATE UNIQUE INDEX "bookings_trip_request_id_key" ON "bookings"("trip_request_id");
CREATE INDEX "bookings_customer_created_idx" ON "bookings"("customer_id", "created_at" DESC);
CREATE INDEX "bookings_trip_status_idx" ON "bookings"("trip_id", "status");
CREATE INDEX "bookings_status_hold_expires_idx" ON "bookings"("status", "hold_expires_at");

CREATE INDEX "booking_status_history_booking_created_idx" ON "booking_status_history"("booking_id", "created_at");

CREATE INDEX "booking_seats_booking_id_idx" ON "booking_seats"("booking_id");
CREATE INDEX "booking_seats_trip_active_idx" ON "booking_seats"("trip_id", "is_active");

CREATE UNIQUE INDEX "booking_vehicles_booking_id_key" ON "booking_vehicles"("booking_id");
CREATE INDEX "booking_vehicles_trip_active_idx" ON "booking_vehicles"("trip_id", "is_active");
CREATE INDEX "booking_vehicles_vehicle_active_idx" ON "booking_vehicles"("vehicle_id", "is_active");

CREATE INDEX "pricing_rules_kind_active_vehicle_idx" ON "pricing_rules"("trip_kind", "is_active", "vehicle_type");
CREATE INDEX "pricing_rules_route_active_idx" ON "pricing_rules"("route_id", "is_active");

CREATE UNIQUE INDEX "payments_merchant_order_id_key" ON "payments"("merchant_order_id");
CREATE INDEX "payments_booking_status_idx" ON "payments"("booking_id", "status");
CREATE INDEX "payments_provider_ref_idx" ON "payments"("provider_key", "provider_reference");

CREATE INDEX "payment_transactions_payment_created_idx" ON "payment_transactions"("payment_id", "created_at");

CREATE UNIQUE INDEX "refunds_refund_reference_key" ON "refunds"("refund_reference");
CREATE INDEX "refunds_payment_status_idx" ON "refunds"("payment_id", "status");

CREATE INDEX "notifications_user_read_created_idx" ON "notifications"("user_id", "read_at", "created_at" DESC);
CREATE INDEX "notifications_channel_status_idx" ON "notifications"("channel", "delivery_status", "created_at");

CREATE INDEX "audit_logs_entity_created_idx" ON "audit_logs"("entity_type", "entity_id", "created_at" DESC);
CREATE INDEX "audit_logs_actor_created_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);
CREATE INDEX "audit_logs_action_created_idx" ON "audit_logs"("action", "created_at" DESC);

CREATE UNIQUE INDEX "system_settings_key_key" ON "system_settings"("key");
CREATE INDEX "system_settings_category_idx" ON "system_settings"("category");

CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records"("expires_at");
CREATE UNIQUE INDEX "idempotency_records_user_endpoint_key_uniq" ON "idempotency_records"("user_id", "endpoint", "idempotency_key");

-- =============================================================================
-- PostGIS GIST Spatial Indexes
-- =============================================================================

CREATE INDEX "vehicles_last_point_gist" ON "vehicles" USING GIST ("last_point");
CREATE INDEX "gps_positions_point_gist" ON "gps_positions" USING GIST ("point");
CREATE INDEX "routes_origin_point_gist" ON "routes" USING GIST ("origin_point");
CREATE INDEX "routes_destination_point_gist" ON "routes" USING GIST ("destination_point");
CREATE INDEX "routes_geometry_gist" ON "routes" USING GIST ("route_geometry");
CREATE INDEX "route_stops_point_gist" ON "route_stops" USING GIST ("point");
CREATE INDEX "trips_origin_point_gist" ON "trips" USING GIST ("origin_point");
CREATE INDEX "trips_destination_point_gist" ON "trips" USING GIST ("destination_point");
CREATE INDEX "trip_requests_pickup_point_gist" ON "trip_requests" USING GIST ("pickup_point");
CREATE INDEX "trip_requests_destination_point_gist" ON "trip_requests" USING GIST ("destination_point");

-- =============================================================================
-- Partial Unique Concurrency & Replay-Prevention Indexes
-- =============================================================================

CREATE UNIQUE INDEX "vehicle_assignments_active_vehicle_uniq"
    ON "vehicle_assignments"("vehicle_id")
    WHERE "is_current" = true;

CREATE UNIQUE INDEX "vehicle_assignments_active_driver_uniq"
    ON "vehicle_assignments"("driver_id")
    WHERE "is_current" = true;

CREATE UNIQUE INDEX "booking_seats_active_trip_seat_uniq"
    ON "booking_seats"("trip_id", "seat_number")
    WHERE "is_active" = true;

CREATE UNIQUE INDEX "booking_vehicles_active_trip_uniq"
    ON "booking_vehicles"("trip_id")
    WHERE "is_active" = true;

CREATE UNIQUE INDEX "trip_requests_accepted_trip_uniq"
    ON "trip_requests"("trip_id")
    WHERE "trip_id" IS NOT NULL;

CREATE UNIQUE INDEX "payment_transactions_provider_tx_uniq"
    ON "payment_transactions"("provider_key", "provider_transaction_id")
    WHERE "provider_transaction_id" IS NOT NULL;

CREATE UNIQUE INDEX "payment_transactions_provider_delivery_uniq"
    ON "payment_transactions"("provider_key", "delivery_id")
    WHERE "delivery_id" IS NOT NULL;

-- =============================================================================
-- Foreign Keys (ON DELETE RESTRICT — Financial & Historical Immutability)
-- =============================================================================

ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "gps_devices" ADD CONSTRAINT "gps_devices_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "gps_positions" ADD CONSTRAINT "gps_positions_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "gps_positions" ADD CONSTRAINT "gps_positions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "gps_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "routes" ADD CONSTRAINT "routes_default_vehicle_id_fkey" FOREIGN KEY ("default_vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "routes" ADD CONSTRAINT "routes_default_driver_id_fkey" FOREIGN KEY ("default_driver_id") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "trips" ADD CONSTRAINT "trips_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips" ADD CONSTRAINT "trips_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips" ADD CONSTRAINT "trips_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_accepted_by_driver_id_fkey" FOREIGN KEY ("accepted_by_driver_id") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_requests" ADD CONSTRAINT "trip_requests_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_trip_request_id_fkey" FOREIGN KEY ("trip_request_id") REFERENCES "trip_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_pickup_stop_id_fkey" FOREIGN KEY ("pickup_stop_id") REFERENCES "route_stops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_dropoff_stop_id_fkey" FOREIGN KEY ("dropoff_stop_id") REFERENCES "route_stops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "booking_status_history" ADD CONSTRAINT "booking_status_history_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_status_history" ADD CONSTRAINT "booking_status_history_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "booking_vehicles" ADD CONSTRAINT "booking_vehicles_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_vehicles" ADD CONSTRAINT "booking_vehicles_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "booking_vehicles" ADD CONSTRAINT "booking_vehicles_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_collected_by_user_id_fkey" FOREIGN KEY ("collected_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "idempotency_records" ADD CONSTRAINT "idempotency_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
