-- Migration 046: Add soft GPS punch telemetry columns to service_jobs
-- Supports non-blocking location capture on startSpecialJob, completeSpecialJob, and failServiceJob.

ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS start_gps_lat NUMERIC(10, 7) NULL,
  ADD COLUMN IF NOT EXISTS start_gps_lng NUMERIC(10, 7) NULL,
  ADD COLUMN IF NOT EXISTS start_gps_accuracy NUMERIC(8, 2) NULL,
  ADD COLUMN IF NOT EXISTS start_gps_distance_meters NUMERIC(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS start_gps_verified BOOLEAN NULL,
  ADD COLUMN IF NOT EXISTS complete_gps_lat NUMERIC(10, 7) NULL,
  ADD COLUMN IF NOT EXISTS complete_gps_lng NUMERIC(10, 7) NULL,
  ADD COLUMN IF NOT EXISTS complete_gps_accuracy NUMERIC(8, 2) NULL,
  ADD COLUMN IF NOT EXISTS complete_gps_distance_meters NUMERIC(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS complete_gps_verified BOOLEAN NULL,
  ADD COLUMN IF NOT EXISTS punch_location_status VARCHAR(30) NULL;
