-- =========================================================================
-- CWP DETAILERS & MOTORS — NON-DESTRUCTIVE UPGRADE TO BRD v1.0 SCHEMA
-- Migration: 033_upgrade_legacy_to_brd_v1.sql
--
-- Purpose:
--   Production databases that previously ran legacy migrations 001..032
--   already had version '001' recorded in meta.schema_migrations, so
--   001_brd_schema.sql was skipped on deploy. This migration (version 033)
--   idempotently and non-destructively upgrades any existing legacy tables
--   to the full BRD v1.0 schema without dropping or erasing any data.
--   On databases where 001_brd_schema.sql already ran, every statement is
--   a safe no-op.
-- =========================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =========================================================================
-- 1. CUSTOMERS & LEADS
-- =========================================================================
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS name_hi VARCHAR(150) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email VARCHAR(150) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS is_lead BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lead_stage VARCHAR(40) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lead_source VARCHAR(60) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS interested_service VARCHAR(100) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS notes TEXT NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lead_notes JSONB NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(100) NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS deletion_reason TEXT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_phone
    ON public.customers (phone)
    WHERE deleted_at IS NULL AND phone IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customers_active
    ON public.customers (is_active, is_lead)
    WHERE deleted_at IS NULL;

DO $$
BEGIN
    -- Drop NOT NULL and set defaults on legacy provenance columns if present
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'source_sheet_name'
    ) THEN
        ALTER TABLE public.customers ALTER COLUMN source_sheet_name DROP NOT NULL;
        ALTER TABLE public.customers ALTER COLUMN source_sheet_name SET DEFAULT 'App';
        EXECUTE 'UPDATE public.customers SET source_sheet_name = ''App'' WHERE source_sheet_name IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'source_row_index'
    ) THEN
        ALTER TABLE public.customers ALTER COLUMN source_row_index DROP NOT NULL;
        ALTER TABLE public.customers ALTER COLUMN source_row_index SET DEFAULT 0;
        EXECUTE 'UPDATE public.customers SET source_row_index = 0 WHERE source_row_index IS NULL';
    END IF;
END $$;

-- =========================================================================
-- 2. SERVICE LOCATIONS
-- =========================================================================
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS label VARCHAR(60) NOT NULL DEFAULT 'Home';
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS address_text_hi TEXT NULL;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS latitude NUMERIC(10, 7) NULL;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS longitude NUMERIC(10, 7) NULL;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS google_maps_url TEXT NULL;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS parking_details VARCHAR(255) NULL;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.service_locations ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.service_locations'::regclass
          AND conname = 'uq_locations_id_customer'
    ) THEN
        ALTER TABLE public.service_locations
            ADD CONSTRAINT uq_locations_id_customer UNIQUE (id, customer_id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_locations_customer
    ON public.service_locations (customer_id)
    WHERE deleted_at IS NULL;

-- =========================================================================
-- 3. VEHICLES
-- =========================================================================
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS location_id UUID NULL;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS seater_type VARCHAR(20) NOT NULL DEFAULT '5_seater';
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS car_model VARCHAR(100) NULL;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS car_color VARCHAR(50) NULL;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

DO $$
BEGIN
    -- Backfill car_model from legacy brand_or_model if present
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'brand_or_model'
    ) THEN
        EXECUTE 'UPDATE public.vehicles SET car_model = COALESCE(car_model, brand_or_model) WHERE car_model IS NULL';
    END IF;

    -- Backfill location_id from default_location_id if present, then from primary service_location
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'vehicles' AND column_name = 'default_location_id'
    ) THEN
        EXECUTE 'UPDATE public.vehicles SET location_id = COALESCE(location_id, default_location_id) WHERE location_id IS NULL';
    END IF;

    UPDATE public.vehicles v
    SET location_id = (
        SELECT sl.id FROM public.service_locations sl
        WHERE sl.customer_id = v.customer_id AND sl.deleted_at IS NULL
        ORDER BY sl.is_primary DESC, sl.created_at ASC
        LIMIT 1
    )
    WHERE v.location_id IS NULL;

    -- Normalize legacy 7_seater -> 5_plus_seater
    UPDATE public.vehicles
    SET seater_type = '5_plus_seater'
    WHERE LOWER(COALESCE(seater_type, '')) IN ('7_seater', '7 seater', '5+ seater', '5_plus_seater');

    UPDATE public.vehicles
    SET seater_type = '5_seater'
    WHERE seater_type IS NULL OR seater_type NOT IN ('5_seater', '5_plus_seater');

    -- Drop any legacy seater_type check constraint that rejects 5_plus_seater
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.vehicles'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%7_seater%'
    ) THEN
        EXECUTE (
            SELECT 'ALTER TABLE public.vehicles DROP CONSTRAINT ' || quote_ident(conname)
            FROM pg_constraint
            WHERE conrelid = 'public.vehicles'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%7_seater%'
            LIMIT 1
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.vehicles'::regclass
          AND conname = 'uq_vehicles_id_customer'
    ) THEN
        ALTER TABLE public.vehicles
            ADD CONSTRAINT uq_vehicles_id_customer UNIQUE (id, customer_id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicles_customer ON public.vehicles (customer_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_vehicles_location ON public.vehicles (location_id) WHERE deleted_at IS NULL;

-- =========================================================================
-- 4. SOLAR INSTALLATIONS
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.solar_installations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    location_id UUID NOT NULL,
    panel_count INTEGER NOT NULL CHECK (panel_count > 0),
    kw_load NUMERIC(8, 2) NULL CHECK (kw_load IS NULL OR kw_load > 0),
    notes TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMPTZ NULL,
    CONSTRAINT fk_solar_location_customer FOREIGN KEY (location_id, customer_id)
        REFERENCES public.service_locations(id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT uq_solar_id_customer UNIQUE (id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_solar_customer
    ON public.solar_installations (customer_id)
    WHERE deleted_at IS NULL;

-- =========================================================================
-- 5. STAFF & STAFF AUTH
-- =========================================================================
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS can_dcc BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS can_car_wash BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS can_solar BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS can_detailing BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'Active';
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS photo_url TEXT NULL;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS weekly_off VARCHAR(30) NULL;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS salary_amount NUMERIC(10, 2) NULL;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS joining_date DATE NULL;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS address TEXT NULL;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS documents JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

DO $$
BEGIN
    -- Backfill status from legacy is_active boolean
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'is_active'
    ) THEN
        EXECUTE $q$
            UPDATE public.staff
            SET status = CASE WHEN COALESCE(is_active, TRUE) THEN 'Active' ELSE 'Inactive' END
            WHERE status IS DISTINCT FROM (CASE WHEN COALESCE(is_active, TRUE) THEN 'Active' ELSE 'Inactive' END)
        $q$;
    END IF;

    -- Backfill salary_amount / joining_date if legacy columns exist
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'salary'
    ) THEN
        EXECUTE 'UPDATE public.staff SET salary_amount = COALESCE(salary_amount, salary) WHERE salary_amount IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'staff' AND column_name = 'date_of_joining'
    ) THEN
        EXECUTE 'UPDATE public.staff SET joining_date = COALESCE(joining_date, date_of_joining) WHERE joining_date IS NULL';
    END IF;

    -- Backfill 4-capability booleans from legacy staff_service_capabilities if present.
    -- Do NOT reference ssc.is_active here — that column may not exist on all DBs.
    -- We check per-column existence inside a nested DO block to be safe.
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'staff_service_capabilities'
    ) THEN
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'staff_service_capabilities' AND column_name = 'is_active'
        ) THEN
            EXECUTE $q$
                UPDATE public.staff s
                SET
                    can_dcc = s.can_dcc OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'daily_car_cleaning' AND ssc.is_active = TRUE
                    ),
                    can_car_wash = s.can_car_wash OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'car_washing' AND ssc.is_active = TRUE
                    ),
                    can_solar = s.can_solar OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'solar_cleaning' AND ssc.is_active = TRUE
                    ),
                    can_detailing = s.can_detailing OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id IN ('detailing', 'interior_detailing', 'exterior_detailing') AND ssc.is_active = TRUE
                    )
            $q$;
        ELSE
            -- No is_active column — backfill all rows unconditionally
            EXECUTE $q$
                UPDATE public.staff s
                SET
                    can_dcc = s.can_dcc OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'daily_car_cleaning'
                    ),
                    can_car_wash = s.can_car_wash OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'car_washing'
                    ),
                    can_solar = s.can_solar OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id = 'solar_cleaning'
                    ),
                    can_detailing = s.can_detailing OR EXISTS (
                        SELECT 1 FROM public.staff_service_capabilities ssc
                        WHERE ssc.staff_id = s.id AND ssc.service_category_id IN ('detailing', 'interior_detailing', 'exterior_detailing')
                    )
            $q$;
        END IF;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_status
    ON public.staff (status)
    WHERE deleted_at IS NULL;

ALTER TABLE public.staff_auth ADD COLUMN IF NOT EXISTS pin_length SMALLINT NOT NULL DEFAULT 6;
ALTER TABLE public.staff_auth ADD COLUMN IF NOT EXISTS display_pin VARCHAR(32) NULL;
DO $$
BEGIN
    ALTER TABLE public.staff_auth ALTER COLUMN salt DROP NOT NULL;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- =========================================================================
-- 6. MASTER CATALOG: SERVICES, PACKAGES, PACKAGE ITEMS, SOLAR TIERS, ADDONS
-- =========================================================================
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS category VARCHAR(20) NULL;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS description TEXT NULL;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS price_5_seater NUMERIC(10, 2) NULL;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS price_5_plus_seater NUMERIC(10, 2) NULL;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    -- Make legacy SEE columns nullable so BRD inserts succeed
    FOREACH col_name IN ARRAY ARRAY['service_code', 'service_category_id', 'service_model', 'status'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'services' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.services ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;

    -- Backfill category & is_active from legacy columns
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'services' AND column_name = 'service_category_id'
    ) THEN
        EXECUTE $q$
            UPDATE public.services
            SET category = CASE service_category_id
                WHEN 'daily_car_cleaning' THEN 'dcc'
                WHEN 'car_washing' THEN 'car_wash'
                WHEN 'solar_cleaning' THEN 'solar'
                WHEN 'detailing' THEN 'detailing'
                WHEN 'interior_detailing' THEN 'detailing'
                WHEN 'exterior_detailing' THEN 'detailing'
                ELSE 'car_wash'
            END
            WHERE category IS NULL
        $q$;
    ELSE
        UPDATE public.services SET category = 'car_wash' WHERE category IS NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'services' AND column_name = 'status'
    ) THEN
        EXECUTE $q$
            UPDATE public.services
            SET is_active = (status = 'active')
            WHERE status IS NOT NULL
        $q$;
    END IF;

    -- Seed canonical BRD services if missing
    INSERT INTO public.services (category, name, description, price_5_seater, price_5_plus_seater, is_active, sort_order)
    SELECT v.category, v.name, v.description, v.p5, v.p5p, TRUE, v.sort_order
    FROM (VALUES
        ('dcc', 'Daily Car Cleaning', 'Daily or alternate-day doorstep exterior & glass car cleaning', 1100::numeric, 1200::numeric, 1),
        ('car_wash', 'Car Wash', 'Full foam exterior wash, wheel arches & interior vacuuming', 600::numeric, 700::numeric, 2),
        ('solar', 'Solar Panel Cleaning', 'Soft-water rooftop solar panel cleaning & efficiency maintenance', NULL::numeric, NULL::numeric, 3),
        ('detailing', 'Interior Detailing', 'Deep interior upholstery, dashboard & cabin sanitization detailing', 1499::numeric, 1799::numeric, 4),
        ('detailing', 'Exterior Detailing', 'Multi-stage exterior rubbing, polishing & paint gloss restoration', 1499::numeric, 1799::numeric, 5),
        ('detailing', 'Ceramic Coating', 'Long-lasting hydrophobic ceramic paint protection', 11999::numeric, 13999::numeric, 6)
    ) AS v(category, name, description, p5, p5p, sort_order)
    WHERE NOT EXISTS (
        SELECT 1 FROM public.services s
        WHERE s.category = v.category AND LOWER(s.name) = LOWER(v.name)
    );
END $$;

-- Packages
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS description TEXT NULL;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS validity_days INTEGER NULL;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS price_5_seater NUMERIC(10, 2) NULL;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS price_5_plus_seater NUMERIC(10, 2) NULL;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['package_code', 'main_service_id', 'validity_value', 'validity_unit', 'pricing_model', 'base_price', 'status'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.packages ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'validity_value'
    ) THEN
        EXECUTE 'UPDATE public.packages SET validity_days = COALESCE(validity_days, validity_value, 30) WHERE validity_days IS NULL';
    ELSE
        UPDATE public.packages SET validity_days = 30 WHERE validity_days IS NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'base_price'
    ) THEN
        EXECUTE 'UPDATE public.packages SET price_5_seater = COALESCE(price_5_seater, base_price), price_5_plus_seater = COALESCE(price_5_plus_seater, base_price) WHERE price_5_seater IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'packages' AND column_name = 'status'
    ) THEN
        EXECUTE 'UPDATE public.packages SET is_active = (status = ''active'') WHERE status IS NOT NULL';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.package_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_id UUID NOT NULL REFERENCES public.packages(id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    frequency VARCHAR(20) NULL CHECK (
        frequency IS NULL OR frequency IN ('daily', 'alternate', 'weekly', 'biweekly', 'monthly', 'one_time')
    ),
    duration_months INTEGER NULL CHECK (duration_months IS NULL OR duration_months > 0),
    CONSTRAINT uq_package_items_pkg_svc UNIQUE (package_id, service_id)
);

CREATE TABLE IF NOT EXISTS public.solar_pricing_tiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tier_name VARCHAR(100) NOT NULL UNIQUE,
    min_panels INTEGER NOT NULL CHECK (min_panels > 0),
    max_panels INTEGER NULL CHECK (max_panels IS NULL OR max_panels >= min_panels),
    per_panel_rate NUMERIC(10, 2) NOT NULL CHECK (per_panel_rate >= 0),
    min_billing_onetime NUMERIC(10, 2) NOT NULL CHECK (min_billing_onetime >= 0),
    min_billing_amc NUMERIC(10, 2) NOT NULL CHECK (min_billing_amc >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO public.solar_pricing_tiers (tier_name, min_panels, max_panels, per_panel_rate, min_billing_onetime, min_billing_amc, is_active)
VALUES
    ('Standard Residential (1-20 Panels)', 1, 20, 35, 399, 299, TRUE),
    ('Medium Rooftop (21-50 Panels)', 21, 50, 30, 599, 499, TRUE),
    ('Commercial Array (51+ Panels)', 51, NULL, 25, 1199, 999, TRUE)
ON CONFLICT (tier_name) DO NOTHING;

-- Addons
ALTER TABLE public.addons ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.addons ADD COLUMN IF NOT EXISTS default_quantity INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.addons ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['addon_code', 'pricing_model', 'default_price', 'status'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'addons' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.addons ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'addons' AND column_name = 'default_price'
    ) THEN
        EXECUTE 'UPDATE public.addons SET price = COALESCE(price, default_price, 0) WHERE price = 0 AND default_price IS NOT NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'addons' AND column_name = 'status'
    ) THEN
        EXECUTE 'UPDATE public.addons SET is_active = (status = ''active'') WHERE status IS NOT NULL';
    END IF;
END $$;

-- =========================================================================
-- 7. CENTRAL BOOKING ENGINE (bookings & booking_addons)
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    package_id UUID NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
    service_id UUID NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    asset_type VARCHAR(10) NOT NULL CHECK (asset_type IN ('vehicle', 'solar')),
    vehicle_id UUID NULL,
    solar_id UUID NULL,
    location_id UUID NOT NULL,
    assigned_dcc_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    frequency VARCHAR(20) NULL CHECK (
        frequency IS NULL OR frequency IN ('daily', 'alternate', 'weekly', 'biweekly', 'monthly', 'one_time')
    ),
    start_date DATE NOT NULL DEFAULT CURRENT_DATE,
    end_date DATE NULL,
    total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('paid', 'unpaid', 'partial')),
    total_count INTEGER NOT NULL DEFAULT 1 CHECK (total_count >= 0),
    remaining_count INTEGER NOT NULL DEFAULT 1 CHECK (remaining_count >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'cancelled')),
    notes TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_bookings_location_customer FOREIGN KEY (location_id, customer_id)
        REFERENCES public.service_locations(id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT fk_bookings_vehicle_customer FOREIGN KEY (vehicle_id, customer_id)
        REFERENCES public.vehicles(id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT fk_bookings_solar_customer FOREIGN KEY (solar_id, customer_id)
        REFERENCES public.solar_installations(id, customer_id) ON DELETE RESTRICT,
    CONSTRAINT chk_bookings_package_or_service CHECK (package_id IS NOT NULL OR service_id IS NOT NULL),
    CONSTRAINT chk_bookings_asset_match CHECK (
        (asset_type = 'vehicle' AND vehicle_id IS NOT NULL AND solar_id IS NULL) OR
        (asset_type = 'solar' AND solar_id IS NOT NULL AND vehicle_id IS NULL)
    ),
    CONSTRAINT chk_bookings_dates CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_bookings_customer ON public.bookings (customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings (status);
CREATE INDEX IF NOT EXISTS idx_bookings_vehicle ON public.bookings (vehicle_id) WHERE vehicle_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_solar ON public.bookings (solar_id) WHERE solar_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.booking_addons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    addon_id UUID NOT NULL REFERENCES public.addons(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0)
);

CREATE INDEX IF NOT EXISTS idx_booking_addons_booking ON public.booking_addons (booking_id);

-- =========================================================================
-- 8. DCC ROUTE PLANNING (routes, route_stops, route_temp_assignments)
-- =========================================================================
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS name VARCHAR(120) NULL;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS area VARCHAR(120) NULL;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS staff_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL;
ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['route_code', 'route_name', 'status', 'created_by'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'routes' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.routes ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'routes' AND column_name = 'route_name'
    ) THEN
        EXECUTE 'UPDATE public.routes SET name = COALESCE(name, route_name, ''Unnamed Route'') WHERE name IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'routes' AND column_name = 'operational_area'
    ) THEN
        EXECUTE 'UPDATE public.routes SET area = COALESCE(area, operational_area) WHERE area IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'routes' AND column_name = 'assigned_staff_id'
    ) THEN
        EXECUTE 'UPDATE public.routes SET staff_id = COALESCE(staff_id, assigned_staff_id) WHERE staff_id IS NULL';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'routes' AND column_name = 'status'
    ) THEN
        EXECUTE 'UPDATE public.routes SET is_active = (status = ''active'') WHERE status IS NOT NULL';
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_routes_staff ON public.routes (staff_id) WHERE is_active = TRUE;

ALTER TABLE public.route_stops ADD COLUMN IF NOT EXISTS booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE SET NULL;
ALTER TABLE public.route_stops ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['subscription_id', 'customer_id'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'route_stops' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.route_stops ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_route_stops_route_seq
    ON public.route_stops (route_id, sequence_order)
    WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.route_temp_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id UUID NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
    original_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
    cover_staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_route_temp_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_route_temp_active_dates
    ON public.route_temp_assignments (route_id, start_date, end_date)
    WHERE is_active = TRUE;

-- =========================================================================
-- 9. JOBS: DCC DAILY JOBS & NON-DCC SERVICE JOBS
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.dcc_daily_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_date DATE NOT NULL,
    booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE SET NULL,
    route_id UUID NULL REFERENCES public.routes(id) ON DELETE SET NULL,
    route_stop_id UUID NULL REFERENCES public.route_stops(id) ON DELETE SET NULL,
    vehicle_id UUID NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    location_id UUID NOT NULL REFERENCES public.service_locations(id) ON DELETE RESTRICT,
    assigned_staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    actual_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
    frequency VARCHAR(20) NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'alternate')),
    status VARCHAR(30) NOT NULL DEFAULT 'auto_generated' CHECK (
        status IN ('auto_generated', 'completed', 'car_not_available', 'missed')
    ),
    photo_url TEXT NULL,
    gps_lat NUMERIC(10, 7) NULL,
    gps_lng NUMERIC(10, 7) NULL,
    gps_accuracy NUMERIC(8, 2) NULL,
    gps_distance_meters NUMERIC(10, 2) NULL,
    gps_verified BOOLEAN NULL,
    client_mutation_id UUID NULL UNIQUE,
    notes TEXT NULL,
    admin_notes TEXT NULL,
    completed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_dcc_daily_jobs_date_vehicle UNIQUE (job_date, vehicle_id)
);

CREATE INDEX IF NOT EXISTS idx_dcc_jobs_date_staff ON public.dcc_daily_jobs (job_date, assigned_staff_id);
CREATE INDEX IF NOT EXISTS idx_dcc_jobs_date_status ON public.dcc_daily_jobs (job_date, status);

ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE SET NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS service_category VARCHAR(20) NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS service_id UUID NULL REFERENCES public.services(id) ON DELETE SET NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS asset_type VARCHAR(10) NOT NULL DEFAULT 'vehicle';
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS solar_id UUID NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS assigned_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS enrolled_at TIMESTAMPTZ NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS before_photos JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS after_photos JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS checklist_results JSONB NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS verified_by VARCHAR(100) NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS auto_verify_at TIMESTAMPTZ NULL;
ALTER TABLE public.service_jobs ADD COLUMN IF NOT EXISTS notes TEXT NULL;

DO $$
DECLARE
    col_name TEXT;
BEGIN
    FOREACH col_name IN ARRAY ARRAY['service_category_id', 'service_type'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'service_jobs' AND column_name = col_name
        ) THEN
            EXECUTE format('ALTER TABLE public.service_jobs ALTER COLUMN %I DROP NOT NULL', col_name);
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'service_jobs' AND column_name = 'service_category_id'
    ) THEN
        EXECUTE $q$
            UPDATE public.service_jobs
            SET service_category = CASE service_category_id
                WHEN 'car_washing' THEN 'car_wash'
                WHEN 'solar_cleaning' THEN 'solar'
                WHEN 'detailing' THEN 'detailing'
                WHEN 'interior_detailing' THEN 'detailing'
                WHEN 'exterior_detailing' THEN 'detailing'
                ELSE 'car_wash'
            END
            WHERE service_category IS NULL
        $q$;
    ELSE
        UPDATE public.service_jobs SET service_category = 'car_wash' WHERE service_category IS NULL;
    END IF;

    UPDATE public.service_jobs
    SET asset_type = CASE
        WHEN solar_id IS NOT NULL OR service_category = 'solar' THEN 'solar'
        ELSE 'vehicle'
    END
    WHERE asset_type IS NULL;

    -- Backfill assigned_staff_id from legacy active staff_assignments if present
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'staff_assignments'
    ) THEN
        EXECUTE $q$
            UPDATE public.service_jobs j
            SET assigned_staff_id = sa.staff_id
            FROM public.staff_assignments sa
            WHERE sa.job_id = j.id AND sa.is_active = TRUE AND j.assigned_staff_id IS NULL
        $q$;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_service_jobs_status ON public.service_jobs (status);
CREATE INDEX IF NOT EXISTS idx_service_jobs_staff_status ON public.service_jobs (assigned_staff_id, status) WHERE assigned_staff_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_service_jobs_auto_verify ON public.service_jobs (auto_verify_at) WHERE status = 'completed' AND auto_verify_at IS NOT NULL;

-- =========================================================================
-- 10. APP SETTINGS & SECURITY TABLES
-- =========================================================================
CREATE TABLE IF NOT EXISTS public.app_settings (
    key VARCHAR(100) PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_by VARCHAR(100) NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO public.app_settings (key, value, updated_by)
VALUES ('auto_verify_hours', '{"hours": 24}'::jsonb, 'migration_033')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS device_id VARCHAR(100) NULL;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS device_label VARCHAR(120) NULL;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS browser VARCHAR(80) NULL;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS os VARCHAR(80) NULL;
ALTER TABLE public.auth_sessions ADD COLUMN IF NOT EXISTS trusted_device_id UUID NULL;

CREATE TABLE IF NOT EXISTS public.admin_trusted_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id UUID NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    device_label VARCHAR(120) NOT NULL,
    browser VARCHAR(80) NOT NULL,
    os VARCHAR(80) NOT NULL,
    first_registered_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    trust_expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    revoked_by VARCHAR(100) NULL,
    ip_address VARCHAR(45) NULL
);

CREATE TABLE IF NOT EXISTS public.admin_security_events (
    id BIGSERIAL PRIMARY KEY,
    event_type VARCHAR(50) NOT NULL,
    actor VARCHAR(100) NOT NULL DEFAULT 'admin',
    ip_address VARCHAR(45) NULL,
    browser VARCHAR(80) NULL,
    os VARCHAR(80) NULL,
    summary TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =========================================================================
-- 11. TRACKING COLUMNS (ensure latest columns exist)
-- =========================================================================
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS device_id VARCHAR(100) NULL;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS app_version VARCHAR(40) NULL;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS network_type VARCHAR(30) NULL;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS connectivity_status VARCHAR(20) NULL;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS permission_status VARCHAR(30) NULL;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS is_valid_fix BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.staff_locations ADD COLUMN IF NOT EXISTS accuracy_tier VARCHAR(20) NULL;

ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS last_received_at TIMESTAMPTZ NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS device_id VARCHAR(100) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS previous_device_id VARCHAR(100) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS device_changed_at TIMESTAMPTZ NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS app_version VARCHAR(40) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS network_type VARCHAR(30) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS connectivity_status VARCHAR(20) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS permission_status VARCHAR(30) NULL;
ALTER TABLE public.staff_tracking_current ADD COLUMN IF NOT EXISTS accuracy_tier VARCHAR(20) NULL;

COMMIT;
