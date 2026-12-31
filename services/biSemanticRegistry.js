'use strict';

/**
 * Canonical Semantic Business-Data Catalogue (Read-Only BI & MCP Discovery).
 *
 * Maps 40+ verified PostgreSQL business entities (from live DB-DEV schema audit)
 * with explicit:
 *   - domain scope authorization (`requiredScope`)
 *   - business-unit SQL containment (`scopeWhere`)
 *   - soft-delete defaults (`defaultWhere`)
 *   - allowlisted fields + types + operators + classification
 *   - explicitly restricted/redacted fields (never selectable)
 *   - allowlisted cross-module relationships (`relations`)
 *
 * Security & privacy tables (admin_users, auth_sessions, otp_challenges,
 * staff_auth, staff_devices, ai_oauth_*, ai_owner_*, etc.) are intentionally
 * excluded from this registry and cannot be queried or discovered.
 */

const ALL_OPS = Object.freeze([
  'count', 'list', 'search', 'get', 'detail', 'filter', 'sort',
  'group', 'aggregate', 'history', 'compare', 'relate', 'analyze',
  'drill_down', 'evidence', 'export'
]);

const f = (col, type = 'string', opts = {}) => Object.freeze({
  col,
  type,
  filterable: opts.filterable !== false,
  sortable: opts.sortable !== false,
  searchable: Boolean(opts.searchable),
  aggregatable: opts.aggregatable ?? (type === 'number' || type === 'currency'),
  classification: opts.classification || 'business',
  description: opts.description || ''
});

const BASE_ENTITIES = Object.freeze({
  // ── 1. CRM & Customers ──────────────────────────────────────────────
  customers: {
    entity: 'customers',
    module: 'CRM',
    description: 'Non-lead customer accounts belonging to the authorized business unit.',
    table: 'public.customers',
    alias: 'c',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeWhere: 'c.business_unit_id = $BU',
    defaultWhere: ['c.deleted_at IS NULL', 'COALESCE(c.is_lead, FALSE) = FALSE'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['deleted_by', 'deletion_reason', 'source_row_index'],
    fields: {
      id: f('c.id', 'uuid'),
      customer_code: f('c.customer_code', 'string', { searchable: true }),
      name: f('c.name', 'string', { searchable: true }),
      name_hi: f('c.name_hi', 'string', { searchable: true }),
      phone: f('c.phone', 'string', { searchable: true, classification: 'pii_contact' }),
      alt_phone: f('c.alt_phone', 'string', { searchable: true, classification: 'pii_contact' }),
      email: f('c.email', 'string', { searchable: true, classification: 'pii_contact' }),
      is_active: f('c.is_active', 'boolean'),
      interested_service: f('c.interested_service', 'string'),
      lead_stage: f('c.lead_stage', 'string'),
      lead_source: f('c.lead_source', 'string'),
      city_id: f('c.city_id', 'uuid'),
      zone_id: f('c.zone_id', 'uuid'),
      enquiry_city_name: f('c.enquiry_city_name', 'string'),
      service_coverage_status: f('c.service_coverage_status', 'string'),
      car_make: f('c.car_make', 'string'),
      car_color: f('c.car_color', 'string'),
      preferred_seater_type: f('c.preferred_seater_type', 'string'),
      panel_count: f('c.panel_count', 'number'),
      solar_kw_load: f('c.solar_kw_load', 'number'),
      quoted_amount: f('c.quoted_amount', 'currency', { classification: 'financial' }),
      quotation_discussed: f('c.quotation_discussed', 'boolean'),
      notes: f('c.notes', 'string', { searchable: true }),
      converted_from_lead_at: f('c.converted_from_lead_at', 'timestamp'),
      created_at: f('c.created_at', 'timestamp'),
      updated_at: f('c.updated_at', 'timestamp')
    },
    relations: {
      city: { target: 'cities', table: 'public.cities', alias: 'ct', on: 'ct.id = c.city_id', requiredScope: 'bi.crm.read', select: { id: 'ct.id', name: 'ct.name', code: 'ct.code' } },
      zone: { target: 'zones', table: 'public.zones', alias: 'zn', on: 'zn.id = c.zone_id', requiredScope: 'bi.crm.read', select: { id: 'zn.id', name: 'zn.name', code: 'zn.code' } }
    }
  },

  leads: {
    entity: 'leads',
    module: 'CRM',
    description: 'CRM leads (customers with is_lead = TRUE), stages, sources, quotes, and conversion status.',
    table: 'public.customers',
    alias: 'l',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeWhere: 'l.business_unit_id = $BU',
    defaultWhere: ['l.deleted_at IS NULL', 'l.is_lead = TRUE'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['deleted_by', 'deletion_reason'],
    fields: {
      id: f('l.id', 'uuid'),
      customer_code: f('l.customer_code', 'string', { searchable: true }),
      name: f('l.name', 'string', { searchable: true }),
      phone: f('l.phone', 'string', { searchable: true, classification: 'pii_contact' }),
      email: f('l.email', 'string', { searchable: true, classification: 'pii_contact' }),
      is_active: f('l.is_active', 'boolean'),
      lead_stage: f('l.lead_stage', 'string'),
      lead_status: f('l.lead_status', 'string'),
      lead_source: f('l.lead_source', 'string'),
      other_source_name: f('l.other_source_name', 'string'),
      interested_service: f('l.interested_service', 'string', { searchable: true }),
      quotation_discussed: f('l.quotation_discussed', 'boolean'),
      quoted_amount: f('l.quoted_amount', 'currency', { classification: 'financial' }),
      enquiry_city_name: f('l.enquiry_city_name', 'string'),
      enquiry_source_channel: f('l.enquiry_source_channel', 'string'),
      service_coverage_status: f('l.service_coverage_status', 'string'),
      referrer_customer_id: f('l.referrer_customer_id', 'uuid'),
      referrer_name_snapshot: f('l.referrer_name_snapshot', 'string'),
      lead_notes: f('l.lead_notes', 'string', { searchable: true }),
      created_at: f('l.created_at', 'timestamp'),
      updated_at: f('l.updated_at', 'timestamp')
    },
    relations: {
      city: { target: 'cities', table: 'public.cities', alias: 'ct', on: 'ct.id = l.city_id', requiredScope: 'bi.crm.read', select: { id: 'ct.id', name: 'ct.name' } }
    }
  },

  customer_addresses: {
    entity: 'customer_addresses',
    module: 'CRM',
    description: 'Customer service locations, parking notes, localities, and authorized geofence coordinates.',
    table: 'public.service_locations',
    alias: 'sl',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeJoin: 'JOIN public.customers sl_c ON sl_c.id = sl.customer_id',
    scopeWhere: 'sl_c.business_unit_id = $BU',
    defaultWhere: ['sl.deleted_at IS NULL'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['photo_storage_key'],
    fields: {
      id: f('sl.id', 'uuid'),
      customer_id: f('sl.customer_id', 'uuid'),
      label: f('sl.label', 'string', { searchable: true }),
      location_name: f('sl.location_name', 'string', { searchable: true }),
      address_type: f('sl.address_type', 'string'),
      address_text: f('sl.address_text', 'string', { searchable: true, classification: 'pii_contact' }),
      locality: f('sl.locality', 'string', { searchable: true }),
      building_society: f('sl.building_society', 'string', { searchable: true }),
      landmark: f('sl.landmark', 'string'),
      city_name: f('sl.city_name', 'string'),
      state_name: f('sl.state_name', 'string'),
      latitude: f('sl.latitude', 'number'),
      longitude: f('sl.longitude', 'number'),
      location_accuracy_m: f('sl.location_accuracy_m', 'number'),
      parking_details: f('sl.parking_details', 'string'),
      is_primary: f('sl.is_primary', 'boolean'),
      is_active: f('sl.is_active', 'boolean'),
      needs_address_review: f('sl.needs_address_review', 'boolean'),
      location_verified_at: f('sl.location_verified_at', 'timestamp'),
      created_at: f('sl.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = sl.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } }
    }
  },

  vehicles: {
    entity: 'vehicles',
    module: 'Assets',
    description: 'Customer vehicles registered for DCC, car wash, and detailing.',
    table: 'public.vehicles',
    alias: 'v',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeJoin: 'JOIN public.customers v_c ON v_c.id = v.customer_id',
    scopeWhere: 'v_c.business_unit_id = $BU',
    defaultWhere: ['v.deleted_at IS NULL'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['photo_storage_key'],
    fields: {
      id: f('v.id', 'uuid'),
      customer_id: f('v.customer_id', 'uuid'),
      registration_no: f('v.registration_no', 'string', { searchable: true }),
      car_make: f('v.car_make', 'string', { searchable: true }),
      car_model: f('v.car_model', 'string', { searchable: true }),
      brand_or_model: f('v.brand_or_model', 'string', { searchable: true }),
      car_color: f('v.car_color', 'string'),
      vehicle_type: f('v.vehicle_type', 'string'),
      seater_type: f('v.seater_type', 'string'),
      location_id: f('v.location_id', 'uuid'),
      is_active: f('v.is_active', 'boolean'),
      created_at: f('v.created_at', 'timestamp'),
      updated_at: f('v.updated_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = v.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      location: { target: 'customer_addresses', table: 'public.service_locations', alias: 'rl', on: 'rl.id = COALESCE(v.location_id, v.default_location_id)', requiredScope: 'bi.crm.read', select: { id: 'rl.id', label: 'rl.label', locality: 'rl.locality', city_name: 'rl.city_name' } }
    }
  },

  solar_installations: {
    entity: 'solar_installations',
    module: 'Solar',
    description: 'Customer solar panel sites, panel counts, and kW load capacities.',
    table: 'public.solar_installations',
    alias: 'si',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'si.business_unit_id = $BU',
    defaultWhere: ['si.deleted_at IS NULL'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('si.id', 'uuid'),
      customer_id: f('si.customer_id', 'uuid'),
      site_label: f('si.site_label', 'string', { searchable: true }),
      panel_count: f('si.panel_count', 'number'),
      kw_load: f('si.kw_load', 'number'),
      is_active: f('si.is_active', 'boolean'),
      city_id: f('si.city_id', 'uuid'),
      zone_id: f('si.zone_id', 'uuid'),
      notes: f('si.notes', 'string'),
      created_at: f('si.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = si.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } }
    }
  },

  solar_site_visit_requests: {
    entity: 'solar_site_visit_requests',
    module: 'Solar',
    description: 'Solar inspection/survey requests, verified panel counts, and quote approvals.',
    table: 'public.solar_site_visit_requests',
    alias: 'svr',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.customers svr_c ON svr_c.id::text = svr.customer_id',
    scopeWhere: 'svr_c.business_unit_id = $BU',
    defaultDateField: 'scheduled_date',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('svr.id', 'string'),
      request_number: f('svr.request_number', 'string', { searchable: true }),
      customer_id: f('svr.customer_id', 'string'),
      solar_installation_id: f('svr.solar_installation_id', 'string'),
      target_plan_name: f('svr.target_plan_name', 'string'),
      requested_panel_count: f('svr.requested_panel_count', 'number'),
      verified_panel_count: f('svr.verified_panel_count', 'number'),
      status: f('svr.status', 'string'),
      assigned_staff_id: f('svr.assigned_staff_id', 'string'),
      scheduled_date: f('svr.scheduled_date', 'date'),
      approved_amount: f('svr.approved_amount', 'currency', { classification: 'financial' }),
      survey_submitted_at: f('svr.survey_submitted_at', 'timestamp'),
      created_at: f('svr.created_at', 'timestamp')
    }
  },

  solar_inspection_records: {
    entity: 'solar_inspection_records',
    module: 'Solar',
    description: 'Solar cleaning inspection outputs, pre/post kW readings, hotspots, and water used.',
    table: 'public.solar_inspection_records',
    alias: 'sir',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.customers sir_c ON sir_c.id = sir.customer_id',
    scopeWhere: 'sir_c.business_unit_id = $BU',
    defaultDateField: 'inspected_at',
    defaultSort: { field: 'inspected_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sir.id', 'uuid'),
      contract_id: f('sir.contract_id', 'uuid'),
      customer_id: f('sir.customer_id', 'uuid'),
      asset_id: f('sir.asset_id', 'uuid'),
      panel_count_checked: f('sir.panel_count_checked', 'number'),
      pre_clean_output_kw: f('sir.pre_clean_output_kw', 'number'),
      post_clean_output_kw: f('sir.post_clean_output_kw', 'number'),
      inverter_status: f('sir.inverter_status', 'string'),
      hotspot_detected: f('sir.hotspot_detected', 'boolean'),
      water_used_liters: f('sir.water_used_liters', 'number'),
      technician_id: f('sir.technician_id', 'uuid'),
      inspected_at: f('sir.inspected_at', 'timestamp')
    }
  },

  // ── 2. Daily Car Cleaning (DCC) ─────────────────────────────────────
  dcc_daily_jobs: {
    entity: 'dcc_daily_jobs',
    module: 'DCC',
    description: 'Authoritative Daily Car Cleaning (DCC) execution records — distinct from non-DCC service_jobs.',
    table: 'public.dcc_daily_jobs',
    alias: 'dj',
    primaryKey: 'id',
    requiredScope: 'bi.dcc.read',
    scopeJoin: 'JOIN public.customers dj_c ON dj_c.id = dj.customer_id',
    scopeWhere: 'dj_c.business_unit_id = $BU',
    defaultDateField: 'job_date',
    defaultSort: { field: 'job_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('dj.id', 'uuid'),
      job_date: f('dj.job_date', 'date'),
      booking_id: f('dj.booking_id', 'uuid'),
      contract_id: f('dj.contract_id', 'uuid'),
      route_id: f('dj.route_id', 'uuid'),
      route_stop_id: f('dj.route_stop_id', 'uuid'),
      vehicle_id: f('dj.vehicle_id', 'uuid'),
      customer_id: f('dj.customer_id', 'uuid'),
      location_id: f('dj.location_id', 'uuid'),
      assigned_staff_id: f('dj.assigned_staff_id', 'uuid'),
      actual_staff_id: f('dj.actual_staff_id', 'uuid'),
      frequency: f('dj.frequency', 'string'),
      status: f('dj.status', 'string'),
      gps_lat: f('dj.gps_lat', 'number'),
      gps_lng: f('dj.gps_lng', 'number'),
      gps_accuracy: f('dj.gps_accuracy', 'number'),
      gps_distance_meters: f('dj.gps_distance_meters', 'number'),
      gps_verified: f('dj.gps_verified', 'boolean'),
      has_photo: f('(dj.photo_url IS NOT NULL)', 'boolean', { description: 'Whether completion photo exists (permanent URL redacted).' }),
      notes: f('dj.notes', 'string', { searchable: true }),
      admin_notes: f('dj.admin_notes', 'string'),
      completed_at: f('dj.completed_at', 'timestamp'),
      cancelled_at: f('dj.cancelled_at', 'timestamp'),
      cancellation_reason: f('dj.cancellation_reason', 'string'),
      created_at: f('dj.created_at', 'timestamp'),
      updated_at: f('dj.updated_at', 'timestamp')
    },
    restrictedFields: ['photo_url'],
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = dj.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      vehicle: { target: 'vehicles', table: 'public.vehicles', alias: 'rv', on: 'rv.id = dj.vehicle_id', requiredScope: 'bi.crm.read', select: { id: 'rv.id', registration_no: 'rv.registration_no', car_make: 'rv.car_make', car_model: 'rv.car_model' } },
      assigned_staff: { target: 'staff', table: 'public.staff', alias: 'ras', on: 'ras.id = dj.assigned_staff_id', requiredScope: 'bi.workforce.read', select: { id: 'ras.id', staff_code: 'ras.staff_code', name: 'ras.name' } },
      actual_staff: { target: 'staff', table: 'public.staff', alias: 'rxs', on: 'rxs.id = dj.actual_staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rxs.id', staff_code: 'rxs.staff_code', name: 'rxs.name' } },
      route: { target: 'routes', table: 'public.routes', alias: 'rr', on: 'rr.id = dj.route_id', requiredScope: 'bi.dcc.read', select: { id: 'rr.id', route_code: 'rr.route_code', route_name: 'COALESCE(rr.route_name, rr.name)' } },
      location: { target: 'customer_addresses', table: 'public.service_locations', alias: 'rl', on: 'rl.id = dj.location_id', requiredScope: 'bi.crm.read', select: { id: 'rl.id', label: 'rl.label', locality: 'rl.locality', city_name: 'rl.city_name' } }
    }
  },

  routes: {
    entity: 'routes',
    module: 'DCC',
    description: 'DCC service routes, assigned staff, operational areas, and active status.',
    table: 'public.routes',
    alias: 'rt',
    primaryKey: 'id',
    requiredScope: 'bi.dcc.read',
    scopeWhere: 'rt.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'route_name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('rt.id', 'uuid'),
      route_code: f('rt.route_code', 'string', { searchable: true }),
      route_name: f('COALESCE(rt.route_name, rt.name)', 'string', { searchable: true }),
      operational_area: f('COALESCE(rt.operational_area, rt.area)', 'string', { searchable: true }),
      status: f('rt.status', 'string'),
      is_active: f('rt.is_active', 'boolean'),
      assigned_staff_id: f('COALESCE(rt.assigned_staff_id, rt.staff_id)', 'uuid'),
      city_id: f('rt.city_id', 'uuid'),
      zone_id: f('rt.zone_id', 'uuid'),
      created_at: f('rt.created_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = COALESCE(rt.assigned_staff_id, rt.staff_id)', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  route_stops: {
    entity: 'route_stops',
    module: 'DCC',
    description: 'Vehicles and customers ordered along each DCC route.',
    table: 'public.route_stops',
    alias: 'rs_t',
    primaryKey: 'id',
    requiredScope: 'bi.dcc.read',
    scopeJoin: 'JOIN public.routes rs_r ON rs_r.id = rs_t.route_id',
    scopeWhere: 'rs_r.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'sequence_order', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('rs_t.id', 'uuid'),
      route_id: f('rs_t.route_id', 'uuid'),
      vehicle_id: f('rs_t.vehicle_id', 'uuid'),
      customer_id: f('rs_t.customer_id', 'uuid'),
      booking_id: f('rs_t.booking_id', 'uuid'),
      location_id: f('rs_t.location_id', 'uuid'),
      sequence_order: f('rs_t.sequence_order', 'number'),
      is_active: f('rs_t.is_active', 'boolean'),
      notes: f('rs_t.notes', 'string'),
      created_at: f('rs_t.created_at', 'timestamp')
    },
    relations: {
      vehicle: { target: 'vehicles', table: 'public.vehicles', alias: 'rv', on: 'rv.id = rs_t.vehicle_id', requiredScope: 'bi.crm.read', select: { id: 'rv.id', registration_no: 'rv.registration_no' } },
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = rs_t.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      route: { target: 'routes', table: 'public.routes', alias: 'rr', on: 'rr.id = rs_t.route_id', requiredScope: 'bi.dcc.read', select: { id: 'rr.id', route_code: 'rr.route_code', route_name: 'COALESCE(rr.route_name, rr.name)' } }
    }
  },

  route_temp_assignments: {
    entity: 'route_temp_assignments',
    module: 'DCC',
    description: 'Temporary cover staff assignments on DCC routes.',
    table: 'public.route_temp_assignments',
    alias: 'rta',
    primaryKey: 'id',
    requiredScope: 'bi.dcc.read',
    scopeJoin: 'JOIN public.routes rta_r ON rta_r.id = rta.route_id',
    scopeWhere: 'rta_r.business_unit_id = $BU',
    defaultDateField: 'start_date',
    defaultSort: { field: 'start_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('rta.id', 'uuid'),
      route_id: f('rta.route_id', 'uuid'),
      original_staff_id: f('rta.original_staff_id', 'uuid'),
      cover_staff_id: f('rta.cover_staff_id', 'uuid'),
      start_date: f('rta.start_date', 'date'),
      end_date: f('rta.end_date', 'date'),
      reason: f('rta.reason', 'string'),
      is_active: f('rta.is_active', 'boolean'),
      created_at: f('rta.created_at', 'timestamp')
    }
  },

  // ── 3. Bookings, Service Jobs & Contracts ───────────────────────────
  bookings: {
    entity: 'bookings',
    module: 'Bookings',
    description: 'Commercial bookings covering DCC, car wash, detailing, and solar services.',
    table: 'public.bookings',
    alias: 'b',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'b.business_unit_id = $BU',
    defaultDateField: 'start_date',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('b.id', 'uuid'),
      customer_id: f('b.customer_id', 'uuid'),
      vehicle_id: f('b.vehicle_id', 'uuid'),
      solar_id: f('b.solar_id', 'uuid'),
      service_id: f('b.service_id', 'uuid'),
      package_id: f('b.package_id', 'uuid'),
      contract_id: f('b.contract_id', 'uuid'),
      asset_type: f('b.asset_type', 'string'),
      frequency: f('b.frequency', 'string'),
      status: f('b.status', 'string'),
      booking_status: f('b.booking_status', 'string'),
      work_status: f('b.work_status', 'string'),
      payment_status: f('b.payment_status', 'string'),
      invoice_status: f('b.invoice_status', 'string'),
      entitlement_status: f('b.entitlement_status', 'string'),
      start_date: f('b.start_date', 'date'),
      end_date: f('b.end_date', 'date'),
      total_amount: f('b.total_amount', 'currency', { classification: 'financial' }),
      paid_amount: f('b.paid_amount', 'currency', { classification: 'financial' }),
      due_amount: f('b.due_amount', 'currency', { classification: 'financial' }),
      total_count: f('b.total_count', 'number'),
      remaining_count: f('b.remaining_count', 'number'),
      assigned_dcc_staff_id: f('b.assigned_dcc_staff_id', 'uuid'),
      serviceability_status: f('b.serviceability_status', 'string'),
      notes: f('b.notes', 'string', { searchable: true }),
      created_at: f('b.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = b.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      vehicle: { target: 'vehicles', table: 'public.vehicles', alias: 'rv', on: 'rv.id = b.vehicle_id', requiredScope: 'bi.crm.read', select: { id: 'rv.id', registration_no: 'rv.registration_no' } },
      service: { target: 'services', table: 'public.services', alias: 'rsv', on: 'rsv.id = b.service_id', requiredScope: 'bi.ops.read', select: { id: 'rsv.id', name: 'rsv.name', category: 'rsv.category' } },
      package: { target: 'packages', table: 'public.packages', alias: 'rpk', on: 'rpk.id = b.package_id', requiredScope: 'bi.ops.read', select: { id: 'rpk.id', name: 'rpk.name' } }
    }
  },

  service_jobs: {
    entity: 'service_jobs',
    module: 'Operations',
    description: 'Non-DCC service jobs (one-time wash, interior/exterior, detailing, solar). Daily Car Cleaning is stored separately in dcc_daily_jobs.',
    table: 'public.service_jobs',
    alias: 'sj',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.customers sj_c ON sj_c.id = sj.customer_id',
    scopeWhere: 'sj_c.business_unit_id = $BU',
    defaultWhere: ['sj.deleted_at IS NULL'],
    defaultDateField: 'scheduled_date',
    defaultSort: { field: 'scheduled_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['photo_storage_key', 'photo_url'],
    fields: {
      id: f('sj.id', 'uuid'),
      customer_id: f('sj.customer_id', 'uuid'),
      booking_id: f('sj.booking_id', 'uuid'),
      vehicle_id: f('sj.vehicle_id', 'uuid'),
      solar_id: f('sj.solar_id', 'uuid'),
      service_id: f('sj.service_id', 'uuid'),
      service_category: f('COALESCE(sj.service_category, sj.service_category_id, sj.service_type)', 'string'),
      service_name_snapshot: f('sj.service_name_snapshot', 'string', { searchable: true }),
      asset_type: f('sj.asset_type', 'string'),
      assigned_staff_id: f('sj.assigned_staff_id', 'uuid'),
      status: f('sj.status', 'string'),
      scheduled_date: f('sj.scheduled_date', 'date'),
      scheduled_time: f('sj.scheduled_time', 'string'),
      duration_minutes: f('sj.duration_minutes', 'number'),
      started_at: f('sj.started_at', 'timestamp'),
      completed_at: f('sj.completed_at', 'timestamp'),
      verified_at: f('sj.verified_at', 'timestamp'),
      service_price: f('sj.service_price', 'currency', { classification: 'financial' }),
      payment_status: f('sj.payment_status', 'string'),
      entitlement_consumed: f('sj.entitlement_consumed', 'boolean'),
      start_gps_verified: f('sj.start_gps_verified', 'boolean'),
      start_gps_distance_meters: f('sj.start_gps_distance_meters', 'number'),
      complete_gps_verified: f('sj.complete_gps_verified', 'boolean'),
      complete_gps_distance_meters: f('sj.complete_gps_distance_meters', 'number'),
      punch_location_status: f('sj.punch_location_status', 'string'),
      before_photo_count: f("COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(sj.before_photos)='array' THEN sj.before_photos ELSE '[]'::jsonb END), 0)", 'number'),
      after_photo_count: f("COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(sj.after_photos)='array' THEN sj.after_photos ELSE '[]'::jsonb END), 0)", 'number'),
      cancellation_reason: f('sj.cancellation_reason', 'string'),
      failure_reason: f('sj.failure_reason', 'string'),
      mismatch_exception_type: f('sj.mismatch_exception_type', 'string'),
      notes: f('sj.notes', 'string', { searchable: true }),
      created_at: f('sj.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = sj.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      vehicle: { target: 'vehicles', table: 'public.vehicles', alias: 'rv', on: 'rv.id = sj.vehicle_id', requiredScope: 'bi.crm.read', select: { id: 'rv.id', registration_no: 'rv.registration_no' } },
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = sj.assigned_staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  contracts: {
    entity: 'contracts',
    module: 'Contracts',
    description: 'DCC and Solar AMC time-bound commercial contracts and renewal lifecycle.',
    table: 'public.contracts',
    alias: 'ct',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'ct.business_unit_id = $BU',
    defaultDateField: 'start_date',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ct.id', 'uuid'),
      contract_number: f('ct.contract_number', 'string', { searchable: true }),
      contract_type: f('ct.contract_type', 'string'),
      status: f('ct.status', 'string'),
      customer_id: f('ct.customer_id', 'uuid'),
      asset_id: f('ct.asset_id', 'uuid'),
      asset_type: f('ct.asset_type', 'string'),
      start_date: f('ct.start_date', 'date'),
      end_date: f('ct.end_date', 'date'),
      service_frequency: f('ct.service_frequency', 'string'),
      billing_frequency: f('ct.billing_frequency', 'string'),
      assigned_staff_id: f('ct.assigned_staff_id', 'uuid'),
      auto_renew: f('ct.auto_renew', 'boolean'),
      cycle_number: f('ct.cycle_number', 'number'),
      panel_count_snapshot: f('ct.panel_count_snapshot', 'number'),
      planned_visits: f('ct.planned_visits', 'number'),
      next_visit_date: f('ct.next_visit_date', 'date'),
      renewal_stopped_at: f('ct.renewal_stopped_at', 'timestamp'),
      renewal_stop_reason: f('ct.renewal_stop_reason', 'string'),
      created_at: f('ct.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = ct.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = ct.assigned_staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  work_occurrences: {
    entity: 'work_occurrences',
    module: 'Operations',
    description: 'Scheduled recurring work occurrences (especially Solar AMC visits and contract-linked jobs).',
    table: 'public.work_occurrences',
    alias: 'wo',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'wo.business_unit_id = $BU',
    defaultDateField: 'scheduled_date',
    defaultSort: { field: 'scheduled_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('wo.id', 'uuid'),
      contract_id: f('wo.contract_id', 'uuid'),
      booking_id: f('wo.booking_id', 'uuid'),
      customer_id: f('wo.customer_id', 'uuid'),
      solar_installation_id: f('wo.solar_installation_id', 'uuid'),
      assigned_staff_id: f('wo.assigned_staff_id', 'uuid'),
      scheduled_date: f('wo.scheduled_date', 'date'),
      work_status: f('wo.work_status', 'string'),
      contract_visit_number: f('wo.contract_visit_number', 'number'),
      rescheduled_from_date: f('wo.rescheduled_from_date', 'date'),
      reschedule_reason: f('wo.reschedule_reason', 'string'),
      cancellation_reason: f('wo.cancellation_reason', 'string'),
      outcome_notes: f('wo.outcome_notes', 'string'),
      completed_at: f('wo.completed_at', 'timestamp'),
      duration_minutes: f('wo.duration_minutes', 'number'),
      created_at: f('wo.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = wo.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = wo.assigned_staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } },
      contract: { target: 'contracts', table: 'public.contracts', alias: 'rct', on: 'rct.id = wo.contract_id', requiredScope: 'bi.ops.read', select: { id: 'rct.id', contract_number: 'rct.contract_number', contract_type: 'rct.contract_type' } }
    }
  },

  entitlement_accounts: {
    entity: 'entitlement_accounts',
    module: 'Entitlements',
    description: 'Customer purchased service entitlement balances (DCC daily, wash credits, solar visits, add-on credits).',
    table: 'public.entitlement_accounts',
    alias: 'ea',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'ea.business_unit_id = $BU',
    defaultDateField: 'valid_from',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ea.id', 'uuid'),
      customer_id: f('ea.customer_id', 'uuid'),
      purchase_snapshot_id: f('ea.purchase_snapshot_id', 'uuid'),
      contract_id: f('ea.contract_id', 'uuid'),
      booking_id: f('ea.booking_id', 'uuid'),
      vehicle_id: f('ea.vehicle_id', 'uuid'),
      asset_id: f('ea.asset_id', 'uuid'),
      service_id: f('ea.service_id', 'uuid'),
      entitlement_kind: f('ea.entitlement_kind', 'string'),
      status: f('ea.status', 'string'),
      purchased_qty: f('ea.purchased_qty', 'number'),
      reserved_qty: f('ea.reserved_qty', 'number'),
      consumed_qty: f('ea.consumed_qty', 'number'),
      expired_qty: f('ea.expired_qty', 'number'),
      adjusted_qty: f('ea.adjusted_qty', 'number'),
      refunded_qty: f('ea.refunded_qty', 'number'),
      remaining_qty: f('ea.remaining_qty', 'number'),
      valid_from: f('ea.valid_from', 'timestamp'),
      valid_to: f('ea.valid_to', 'timestamp'),
      created_at: f('ea.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = ea.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } }
    }
  },

  entitlement_ledger: {
    entity: 'entitlement_ledger',
    module: 'Entitlements',
    description: 'Append-only ledger of entitlement grants, reservations, consumptions, reversals, and expiries.',
    table: 'public.entitlement_ledger',
    alias: 'el',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.entitlement_accounts el_ea ON el_ea.id = el.entitlement_account_id',
    scopeWhere: 'el_ea.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('el.id', 'uuid'),
      entitlement_account_id: f('el.entitlement_account_id', 'uuid'),
      entry_type: f('el.entry_type', 'string'),
      event_type: f('el.event_type', 'string'),
      quantity: f('el.quantity', 'number'),
      balance_after: f('el.balance_after', 'number'),
      reference_type: f('el.reference_type', 'string'),
      reference_id: f('el.reference_id', 'string'),
      work_occurrence_id: f('el.work_occurrence_id', 'uuid'),
      reason: f('el.reason', 'string'),
      created_at: f('el.created_at', 'timestamp')
    }
  },

  purchase_snapshots: {
    entity: 'purchase_snapshots',
    module: 'Catalogue',
    description: 'Immutable commercial purchase snapshots capturing package prices, discounts, and terms at sale time.',
    table: 'public.purchase_snapshots',
    alias: 'ps',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'ps.business_unit_id = $BU',
    defaultDateField: 'purchased_at',
    defaultSort: { field: 'purchased_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ps.id', 'uuid'),
      sale_reference: f('ps.sale_reference', 'string', { searchable: true }),
      customer_id: f('ps.customer_id', 'uuid'),
      package_id: f('ps.package_id', 'uuid'),
      package_name: f('ps.package_name', 'string', { searchable: true }),
      vehicle_segment: f('ps.vehicle_segment', 'string'),
      base_price: f('ps.base_price', 'currency', { classification: 'financial' }),
      discount_amount: f('ps.discount_amount', 'currency', { classification: 'financial' }),
      final_price: f('ps.final_price', 'currency', { classification: 'financial' }),
      status: f('ps.status', 'string'),
      purchased_at: f('ps.purchased_at', 'timestamp')
    }
  },

  services: {
    entity: 'services',
    module: 'Catalogue',
    description: 'Canonical service catalogue definitions and pricing.',
    table: 'public.services',
    alias: 'sv',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'TRUE', // Global catalogue across business units
    defaultWhere: ['sv.archived_at IS NULL'],
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sv.id', 'uuid'),
      service_code: f('sv.service_code', 'string', { searchable: true }),
      name: f('sv.name', 'string', { searchable: true }),
      category: f('COALESCE(sv.category, sv.service_category_id)', 'string'),
      service_model: f('sv.service_model', 'string'),
      asset_type: f('sv.asset_type', 'string'),
      price_5_seater: f('sv.price_5_seater', 'currency', { classification: 'financial' }),
      price_5_plus_seater: f('sv.price_5_plus_seater', 'currency', { classification: 'financial' }),
      duration_minutes: f('COALESCE(sv.duration_minutes, sv.expected_duration_minutes)', 'number'),
      is_active: f('sv.is_active', 'boolean'),
      status: f('sv.status', 'string')
    }
  },

  packages: {
    entity: 'packages',
    module: 'Catalogue',
    description: 'Canonical sellable service packages and validity rules.',
    table: 'public.packages',
    alias: 'pk',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'TRUE',
    defaultWhere: ['pk.archived_at IS NULL'],
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pk.id', 'uuid'),
      package_code: f('pk.package_code', 'string', { searchable: true }),
      name: f('pk.name', 'string', { searchable: true }),
      vehicle_segment: f('pk.vehicle_segment', 'string'),
      pricing_model: f('pk.pricing_model', 'string'),
      base_price: f('pk.base_price', 'currency', { classification: 'financial' }),
      price_5_seater: f('pk.price_5_seater', 'currency', { classification: 'financial' }),
      price_5_plus_seater: f('pk.price_5_plus_seater', 'currency', { classification: 'financial' }),
      validity_days: f('pk.validity_days', 'number'),
      is_active: f('pk.is_active', 'boolean'),
      status: f('pk.status', 'string')
    }
  },

  // ── 4. Workforce & Attendance (Strict KYC & Compensation Redaction) ─
  staff: {
    entity: 'staff',
    module: 'Workforce',
    description: 'Staff operational profiles and service capabilities (KYC documents, credentials, bank details, and salary strictly excluded).',
    table: 'public.staff',
    alias: 'st',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeWhere: 'st.business_unit_id = $BU',
    defaultWhere: ['st.deleted_at IS NULL'],
    defaultDateField: 'created_at',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    restrictedFields: [
      'aadhar_number', 'aadhar_front_url', 'aadhar_back_url', 'bank_passbook_url',
      'pan_number', 'pan_card_url', 'driving_license_number', 'driving_license_url',
      'salary', 'salary_amount', 'documents', 'primary_device_id', 'emergency_contact_phone'
    ],
    fields: {
      id: f('st.id', 'uuid'),
      staff_code: f('st.staff_code', 'string', { searchable: true }),
      name: f('st.name', 'string', { searchable: true }),
      designation_id: f('st.designation_id', 'string'),
      team_name: f('st.team_name', 'string'),
      work_type: f('st.work_type', 'string'),
      employment_type: f('st.employment_type', 'string'),
      employment_status: f('st.employment_status', 'string'),
      status: f('st.status', 'string'),
      is_active: f('st.is_active', 'boolean'),
      can_dcc: f('st.can_dcc', 'boolean'),
      can_car_wash: f('st.can_car_wash', 'boolean'),
      can_solar: f('st.can_solar', 'boolean'),
      can_detailing: f('st.can_detailing', 'boolean'),
      weekly_off: f('st.weekly_off', 'string'),
      shift_start_time: f('st.shift_start_time', 'string'),
      shift_end_time: f('st.shift_end_time', 'string'),
      max_daily_jobs: f('st.max_daily_jobs', 'number'),
      city_id: f('st.city_id', 'uuid'),
      zone_id: f('st.zone_id', 'uuid'),
      date_of_joining: f('COALESCE(st.date_of_joining, st.joining_date)', 'date'),
      exit_date: f('st.exit_date', 'date'),
      created_at: f('st.created_at', 'timestamp')
    }
  },

  staff_attendance_logs: {
    entity: 'staff_attendance_logs',
    module: 'Workforce',
    description: 'Daily staff attendance check-in/check-out records, worked hours, late/early flags, and geofence outcomes.',
    table: 'public.staff_attendance_logs',
    alias: 'sal',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeJoin: 'JOIN public.staff sal_s ON sal_s.id = sal.staff_id',
    scopeWhere: 'COALESCE(sal.business_unit_id, sal_s.business_unit_id) = $BU',
    defaultDateField: 'attendance_date',
    defaultSort: { field: 'attendance_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['checkin_device_id', 'checkout_device_id', 'checkin_photo_url', 'checkout_photo_url'],
    fields: {
      id: f('sal.id', 'number'),
      staff_id: f('sal.staff_id', 'uuid'),
      attendance_date: f('sal.attendance_date', 'date'),
      status: f('sal.status', 'string'),
      verification_status: f('sal.verification_status', 'string'),
      checkin_at: f('sal.checkin_at', 'timestamp'),
      checkout_at: f('sal.checkout_at', 'timestamp'),
      worked_hours: f('sal.worked_hours', 'number'),
      overtime_minutes: f('sal.overtime_minutes', 'number'),
      late_minutes: f('sal.late_minutes', 'number'),
      early_departure_minutes: f('sal.early_departure_minutes', 'number'),
      is_late: f('sal.is_late', 'boolean'),
      is_early_departure: f('sal.is_early_departure', 'boolean'),
      checkin_distance_m: f('sal.checkin_distance_m', 'number'),
      checkin_geofence_status: f('sal.checkin_geofence_status', 'string'),
      checkin_geofence_outcome: f('sal.checkin_geofence_outcome', 'string'),
      checkin_device_mismatch: f('sal.checkin_device_mismatch', 'boolean'),
      checkout_distance_m: f('sal.checkout_distance_m', 'number'),
      checkout_geofence_status: f('sal.checkout_geofence_status', 'string'),
      checkout_geofence_outcome: f('sal.checkout_geofence_outcome', 'string'),
      checkout_device_mismatch: f('sal.checkout_device_mismatch', 'boolean'),
      checkout_outside_confirmed: f('sal.checkout_outside_confirmed', 'boolean'),
      has_checkin_photo: f('(sal.checkin_photo_url IS NOT NULL)', 'boolean'),
      has_checkout_photo: f('(sal.checkout_photo_url IS NOT NULL)', 'boolean'),
      admin_note: f('sal.admin_note', 'string'),
      created_at: f('sal.created_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = sal.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name', designation_id: 'rs.designation_id' } }
    }
  },

  leave_requests: {
    entity: 'leave_requests',
    module: 'Workforce',
    description: 'Staff leave requests, types, date ranges, and approval statuses.',
    table: 'public.leave_requests',
    alias: 'lr',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeJoin: 'JOIN public.staff lr_s ON lr_s.id = lr.staff_id',
    scopeWhere: 'COALESCE(lr.business_unit_id, lr_s.business_unit_id) = $BU',
    defaultDateField: 'start_date',
    defaultSort: { field: 'start_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('lr.id', 'uuid'),
      staff_id: f('lr.staff_id', 'uuid'),
      leave_type_code: f('lr.leave_type_code', 'string'),
      start_date: f('lr.start_date', 'date'),
      end_date: f('lr.end_date', 'date'),
      days_count: f('lr.days_count', 'number'),
      status: f('lr.status', 'string'),
      reason: f('lr.reason', 'string'),
      reviewed_at: f('lr.reviewed_at', 'timestamp'),
      review_note: f('lr.review_note', 'string'),
      created_at: f('lr.created_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = lr.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  fuel_claims: {
    entity: 'fuel_claims',
    module: 'Workforce',
    description: 'Staff fuel reimbursement claims, distance, rates, and approval statuses.',
    table: 'public.fuel_claims',
    alias: 'fc',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeWhere: 'fc.business_unit_id = $BU',
    defaultDateField: 'claim_date',
    defaultSort: { field: 'claim_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('fc.id', 'uuid'),
      staff_id: f('fc.staff_id', 'uuid'),
      claim_date: f('fc.claim_date', 'date'),
      distance_km: f('fc.distance_km', 'number'),
      approved_kilometers: f('fc.approved_kilometers', 'number'),
      rate_per_km: f('fc.rate_per_km', 'currency', { classification: 'financial' }),
      amount: f('fc.amount', 'currency', { classification: 'financial' }),
      status: f('fc.status', 'string'),
      notes: f('fc.notes', 'string'),
      approved_at: f('fc.approved_at', 'timestamp'),
      rejection_reason: f('fc.rejection_reason', 'string'),
      created_at: f('fc.created_at', 'timestamp')
    }
  },

  // ── 5. Evidence, GPS & Operational Exceptions ───────────────────────
  service_evidence_records: {
    entity: 'service_evidence_records',
    module: 'Evidence',
    description: 'Immutable service evidence ledger including image hashes, dimensions, GPS, geofence results, duplicate flags, and verification status.',
    table: 'public.service_evidence_records',
    alias: 'ser',
    primaryKey: 'id',
    requiredScope: 'bi.evidence.read',
    scopeWhere: 'ser.business_unit_id = $BU',
    defaultDateField: 'server_received_at',
    defaultSort: { field: 'server_received_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['storage_ref'],
    fields: {
      id: f('ser.id', 'uuid'),
      target_type: f('ser.target_type', 'string'),
      target_id: f('ser.target_id', 'string'),
      job_id: f('ser.job_id', 'uuid'),
      booking_id: f('ser.booking_id', 'uuid'),
      staff_id: f('ser.staff_id', 'uuid'),
      customer_id: f('ser.customer_id', 'uuid'),
      vehicle_id: f('ser.vehicle_id', 'uuid'),
      evidence_type: f('ser.evidence_type', 'string'),
      evidence_source: f('ser.evidence_source', 'string'),
      verification_status: f('ser.verification_status', 'string'),
      geofence_result: f('ser.geofence_result', 'string'),
      geofence_radius_meters: f('ser.geofence_radius_meters', 'number'),
      gps_lat: f('ser.gps_lat', 'number'),
      gps_lng: f('ser.gps_lng', 'number'),
      gps_accuracy_meters: f('ser.gps_accuracy_meters', 'number'),
      gps_distance_meters: f('ser.gps_distance_meters', 'number'),
      gps_captured_at: f('ser.gps_captured_at', 'timestamp'),
      client_captured_at: f('ser.client_captured_at', 'timestamp'),
      server_received_at: f('ser.server_received_at', 'timestamp'),
      sha256_hash: f('ser.sha256_hash', 'string'),
      perceptual_hash: f('ser.perceptual_hash', 'string'),
      duplicate_of_evidence_id: f('ser.duplicate_of_evidence_id', 'uuid'),
      duplicate_scope: f('ser.duplicate_scope', 'string'),
      image_width: f('ser.image_width', 'number'),
      image_height: f('ser.image_height', 'number'),
      is_invalidated: f('ser.is_invalidated', 'boolean'),
      invalidation_reason: f('ser.invalidation_reason', 'string'),
      fraud_flags: f('ser.fraud_flags', 'json', { sortable: false, filterable: false, aggregatable: false })
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = ser.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } },
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = ser.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } },
      vehicle: { target: 'vehicles', table: 'public.vehicles', alias: 'rv', on: 'rv.id = ser.vehicle_id', requiredScope: 'bi.crm.read', select: { id: 'rv.id', registration_no: 'rv.registration_no' } }
    }
  },

  staff_tracking_events: {
    entity: 'staff_tracking_events',
    module: 'Exceptions',
    description: 'Operational tracking anomalies, geofence events, stoppages, and field alerts.',
    table: 'public.staff_tracking_events',
    alias: 'ste',
    primaryKey: 'id',
    requiredScope: 'bi.exceptions.read',
    scopeJoin: 'JOIN public.staff ste_s ON ste_s.id = ste.staff_id',
    scopeWhere: 'ste_s.business_unit_id = $BU',
    defaultDateField: 'event_date',
    defaultSort: { field: 'occurred_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ste.id', 'uuid'),
      staff_id: f('ste.staff_id', 'uuid'),
      job_id: f('ste.job_id', 'uuid'),
      event_type: f('ste.event_type', 'string'),
      severity: f('ste.severity', 'string'),
      title: f('ste.title', 'string', { searchable: true }),
      details: f('ste.details', 'string'),
      distance_meters: f('ste.distance_meters', 'number'),
      accuracy_meters: f('ste.accuracy_meters', 'number'),
      duration_minutes: f('ste.duration_minutes', 'number'),
      is_active: f('ste.is_active', 'boolean'),
      acknowledged_at: f('ste.acknowledged_at', 'timestamp'),
      event_date: f('ste.event_date', 'date'),
      occurred_at: f('ste.occurred_at', 'timestamp'),
      resolved_at: f('ste.resolved_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = ste.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  // ── 6. Finance, Payments, Invoices & Adjustments ────────────────────
  payments: {
    entity: 'payments',
    module: 'Finance',
    description: 'Canonical effective payment records including verification status, allocations, refunds, unallocated balances, and custody status.',
    table: 'public.v_payments_effective',
    alias: 'vp',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'vp.business_unit_id = $BU',
    defaultDateField: 'effective_payment_date',
    defaultSort: { field: 'recorded_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('vp.id', 'uuid'),
      receipt_number: f('vp.receipt_number', 'string', { searchable: true }),
      customer_id: f('vp.customer_id', 'uuid'),
      customer_name: f('vp.customer_name', 'string', { searchable: true }),
      booking_id: f('vp.booking_id', 'uuid'),
      amount: f('vp.amount', 'currency', { classification: 'financial' }),
      allocated_amount: f('vp.allocated_amount', 'currency', { classification: 'financial' }),
      refund_reserved_amount: f('vp.refund_reserved_amount', 'currency', { classification: 'financial' }),
      refunded_amount: f('vp.refunded_amount', 'currency', { classification: 'financial' }),
      unallocated_balance: f('vp.unallocated_balance', 'currency', { classification: 'financial' }),
      payment_mode: f('vp.payment_mode', 'string'),
      effective_receiving_account_name: f('vp.effective_receiving_account_name', 'string'),
      effective_account_type: f('vp.effective_account_type', 'string'),
      effective_payment_date: f('vp.effective_payment_date', 'date'),
      original_payment_date: f('vp.original_payment_date', 'date'),
      verification_status: f('vp.verification_status', 'string'),
      reference_no: f('vp.reference_no', 'string', { searchable: true }),
      collected_by_staff_id: f('vp.collected_by_staff_id', 'uuid'),
      recorded_at: f('vp.recorded_at', 'timestamp'),
      notes: f('vp.notes', 'string')
    }
  },

  billing_documents: {
    entity: 'billing_documents',
    module: 'Finance',
    description: 'Canonical invoices, standard service bills, advance receipts, payment receipts, credit notes, and adjustment notes.',
    table: 'public.billing_documents',
    alias: 'bd',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'bd.business_unit_id = $BU',
    defaultDateField: 'issue_date',
    defaultSort: { field: 'issue_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('bd.id', 'uuid'),
      document_number: f('bd.document_number', 'string', { searchable: true }),
      financial_year: f('bd.financial_year', 'string'),
      doc_type: f('bd.doc_type', 'string'),
      document_status: f('bd.document_status', 'string'),
      settlement_status: f('bd.settlement_status', 'string'),
      customer_id: f('bd.customer_id', 'uuid'),
      booking_id: f('bd.booking_id', 'uuid'),
      contract_id: f('bd.contract_id', 'uuid'),
      buyer_legal_name: f('bd.buyer_legal_name', 'string', { searchable: true }),
      subtotal: f('bd.subtotal', 'currency', { classification: 'financial' }),
      discount_amount: f('bd.discount_amount', 'currency', { classification: 'financial' }),
      taxable_value: f('bd.taxable_value', 'currency', { classification: 'financial' }),
      cgst_amount: f('bd.cgst_amount', 'currency', { classification: 'financial' }),
      sgst_amount: f('bd.sgst_amount', 'currency', { classification: 'financial' }),
      igst_amount: f('bd.igst_amount', 'currency', { classification: 'financial' }),
      total_amount: f('bd.total_amount', 'currency', { classification: 'financial' }),
      allocated_amount: f('bd.allocated_amount', 'currency', { classification: 'financial' }),
      credited_amount: f('bd.credited_amount', 'currency', { classification: 'financial' }),
      written_off_amount: f('bd.written_off_amount', 'currency', { classification: 'financial' }),
      outstanding_balance: f('bd.outstanding_balance', 'currency', { classification: 'financial' }),
      issue_date: f('bd.issue_date', 'date'),
      due_date: f('bd.due_date', 'date'),
      issued_at: f('bd.issued_at', 'timestamp'),
      cancelled_at: f('bd.cancelled_at', 'timestamp'),
      cancellation_reason: f('bd.cancellation_reason', 'string'),
      created_at: f('bd.created_at', 'timestamp')
    },
    relations: {
      customer: { target: 'customers', table: 'public.customers', alias: 'rc', on: 'rc.id = bd.customer_id', requiredScope: 'bi.crm.read', select: { id: 'rc.id', customer_code: 'rc.customer_code', name: 'rc.name' } }
    }
  },

  payment_allocations: {
    entity: 'payment_allocations',
    module: 'Finance',
    description: 'Allocation mapping from received payments to invoices, bookings, and contracts.',
    table: 'public.payment_allocations',
    alias: 'pa',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeJoin: 'JOIN public.payments pa_p ON pa_p.id = pa.payment_id',
    scopeWhere: 'pa_p.business_unit_id = $BU',
    defaultDateField: 'allocated_at',
    defaultSort: { field: 'allocated_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pa.id', 'uuid'),
      payment_id: f('pa.payment_id', 'uuid'),
      invoice_id: f('pa.invoice_id', 'uuid'),
      booking_id: f('pa.booking_id', 'uuid'),
      contract_id: f('pa.contract_id', 'uuid'),
      allocated_amount: f('pa.allocated_amount', 'currency', { classification: 'financial' }),
      status: f('pa.status', 'string'),
      allocated_at: f('pa.allocated_at', 'timestamp'),
      reversed_at: f('pa.reversed_at', 'timestamp'),
      reversal_reason: f('pa.reversal_reason', 'string')
    }
  },

  refund_requests: {
    entity: 'refund_requests',
    module: 'Finance',
    description: 'Customer refund requests and processing statuses (bank/payout account details strictly excluded).',
    table: 'public.refund_requests',
    alias: 'rf',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'rf.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['payout_account_details'],
    fields: {
      id: f('rf.id', 'uuid'),
      refund_number: f('rf.refund_number', 'string', { searchable: true }),
      customer_id: f('rf.customer_id', 'uuid'),
      payment_id: f('rf.payment_id', 'uuid'),
      credit_note_id: f('rf.credit_note_id', 'uuid'),
      amount: f('rf.amount', 'currency', { classification: 'financial' }),
      status: f('rf.status', 'string'),
      refund_mode: f('rf.refund_mode', 'string'),
      reason: f('rf.reason', 'string'),
      execution_date: f('rf.execution_date', 'date'),
      completed_at: f('rf.completed_at', 'timestamp'),
      reversed_at: f('rf.reversed_at', 'timestamp'),
      created_at: f('rf.created_at', 'timestamp')
    }
  },

  customer_credit_balances: {
    entity: 'customer_credit_balances',
    module: 'Finance',
    description: 'Available and applied customer credit balances from credit notes.',
    table: 'public.customer_credit_balances',
    alias: 'ccb',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'ccb.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ccb.id', 'uuid'),
      customer_id: f('ccb.customer_id', 'uuid'),
      source_credit_document_id: f('ccb.source_credit_document_id', 'uuid'),
      excess_credit_generated: f('ccb.excess_credit_generated', 'currency', { classification: 'financial' }),
      credit_reapplied_to_parent: f('ccb.credit_reapplied_to_parent', 'currency', { classification: 'financial' }),
      credit_applied_to_other_docs: f('ccb.credit_applied_to_other_docs', 'currency', { classification: 'financial' }),
      credit_reserved_for_refund: f('ccb.credit_reserved_for_refund', 'currency', { classification: 'financial' }),
      credit_refunded_amount: f('ccb.credit_refunded_amount', 'currency', { classification: 'financial' }),
      remaining_unapplied_credit: f('ccb.remaining_unapplied_credit', 'currency', { classification: 'financial' }),
      created_at: f('ccb.created_at', 'timestamp')
    }
  },

  write_off_records: {
    entity: 'write_off_records',
    module: 'Finance',
    description: 'Approved invoice write-offs.',
    table: 'public.write_off_records',
    alias: 'wof',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'wof.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('wof.id', 'uuid'),
      customer_id: f('wof.customer_id', 'uuid'),
      invoice_id: f('wof.invoice_id', 'uuid'),
      amount: f('wof.amount', 'currency', { classification: 'financial' }),
      reason: f('wof.reason', 'string'),
      created_at: f('wof.created_at', 'timestamp')
    }
  },

  financial_ledger_entries: {
    entity: 'financial_ledger_entries',
    module: 'Finance',
    description: 'Append-only financial ledger postings.',
    table: 'public.financial_ledger_entries',
    alias: 'fle',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'fle.business_unit_id = $BU',
    defaultDateField: 'effective_date',
    defaultSort: { field: 'recorded_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('fle.id', 'uuid'),
      transaction_ref: f('fle.transaction_ref', 'string', { searchable: true }),
      customer_id: f('fle.customer_id', 'uuid'),
      source_document_type: f('fle.source_document_type', 'string'),
      source_document_id: f('fle.source_document_id', 'uuid'),
      entry_type: f('fle.entry_type', 'string'),
      direction: f('fle.direction', 'string'),
      amount: f('fle.amount', 'currency', { classification: 'financial' }),
      effective_date: f('fle.effective_date', 'date'),
      recorded_at: f('fle.recorded_at', 'timestamp')
    }
  },

  // ── 7. Communications, Enquiries & Reference Entities ─────────────────
  communication_messages: {
    entity: 'communication_messages',
    module: 'Communications',
    description: 'Outbound/inbound communication delivery tracking (encrypted message body and raw address hashes strictly excluded).',
    table: 'public.communication_messages',
    alias: 'cm',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeWhere: 'cm.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['rendered_content_enc', 'recipient_address_hash'],
    fields: {
      id: f('cm.id', 'uuid'),
      channel: f('cm.channel', 'string'),
      message_type: f('cm.message_type', 'string'),
      message_category: f('cm.message_category', 'string'),
      recipient_type: f('cm.recipient_type', 'string'),
      recipient_id: f('cm.recipient_id', 'uuid'),
      recipient_address_masked: f('cm.recipient_address_masked', 'string'),
      status: f('cm.status', 'string'),
      provider_acceptance_state: f('cm.provider_acceptance_state', 'string'),
      suppression_reason: f('cm.suppression_reason', 'string'),
      error_code: f('cm.error_code', 'string'),
      sent_at: f('cm.sent_at', 'timestamp'),
      delivered_at: f('cm.delivered_at', 'timestamp'),
      failed_at: f('cm.failed_at', 'timestamp'),
      created_at: f('cm.created_at', 'timestamp')
    }
  },

  public_enquiry_submissions: {
    entity: 'public_enquiry_submissions',
    module: 'CRM',
    description: 'Website/public booking enquiries submitted via /book (IP and user-agent hashes strictly excluded).',
    table: 'public.public_enquiry_submissions',
    alias: 'pe',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeJoin: 'LEFT JOIN public.customers pe_c ON pe_c.id = pe.customer_id',
    scopeWhere: '(pe_c.business_unit_id = $BU OR pe.customer_id IS NULL)',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['client_ip_hash', 'user_agent_hash'],
    fields: {
      id: f('pe.id', 'uuid'),
      enquiry_ref: f('pe.enquiry_ref', 'string', { searchable: true }),
      customer_id: f('pe.customer_id', 'uuid'),
      service_choice: f('pe.service_choice', 'string'),
      service_coverage_status: f('pe.service_coverage_status', 'string'),
      city_name: f('pe.city_name', 'string', { searchable: true }),
      locality_name: f('pe.locality_name', 'string', { searchable: true }),
      submitted_name: f('pe.submitted_name', 'string', { searchable: true }),
      submitted_phone: f('pe.submitted_phone', 'string', { classification: 'pii_contact' }),
      seater_type: f('pe.seater_type', 'string'),
      registration_no: f('pe.registration_no', 'string', { searchable: true }),
      panel_count: f('pe.panel_count', 'number'),
      kw_load: f('pe.kw_load', 'number'),
      created_at: f('pe.created_at', 'timestamp')
    }
  },

  admin_notifications: {
    entity: 'admin_notifications',
    module: 'Operations',
    description: 'System-generated operational alerts and notifications for the business unit.',
    table: 'public.admin_notifications',
    alias: 'an',
    primaryKey: 'id',
    requiredScope: 'bi.read',
    scopeWhere: '(an.business_unit_id = $BU OR an.business_unit_id IS NULL)',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('an.id', 'uuid'),
      severity: f('an.severity', 'string'),
      category: f('an.category', 'string'),
      title: f('an.title', 'string', { searchable: true }),
      message: f('an.message', 'string'),
      entity_type: f('an.entity_type', 'string'),
      entity_id: f('an.entity_id', 'string'),
      is_read: f('an.is_read', 'boolean'),
      created_at: f('an.created_at', 'timestamp')
    }
  },

  cities: {
    entity: 'cities',
    module: 'Organization',
    description: 'Active cities configured for the business unit.',
    table: 'public.cities',
    alias: 'cty',
    primaryKey: 'id',
    requiredScope: 'bi.read',
    scopeWhere: 'cty.business_unit_id = $BU',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ['count', 'list', 'search', 'get', 'filter', 'sort'],
    fields: {
      id: f('cty.id', 'uuid'),
      code: f('cty.code', 'string', { searchable: true }),
      name: f('cty.name', 'string', { searchable: true }),
      state_name: f('COALESCE(cty.state_name, cty.state)', 'string'),
      timezone: f('cty.timezone', 'string'),
      is_active: f('cty.is_active', 'boolean')
    }
  },

  zones: {
    entity: 'zones',
    module: 'Organization',
    description: 'Service zones under configured cities.',
    table: 'public.zones',
    alias: 'zne',
    primaryKey: 'id',
    requiredScope: 'bi.read',
    scopeJoin: 'JOIN public.cities zne_c ON zne_c.id = zne.city_id',
    scopeWhere: 'zne_c.business_unit_id = $BU',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ['count', 'list', 'search', 'get', 'filter', 'sort'],
    fields: {
      id: f('zne.id', 'uuid'),
      city_id: f('zne.city_id', 'uuid'),
      code: f('zne.code', 'string', { searchable: true }),
      name: f('zne.name', 'string', { searchable: true }),
      is_active: f('zne.is_active', 'boolean')
    }
  }
});

const { EXTRA_ENTITIES } = require('./biSemanticExtraEntities');

const ENTITIES = Object.freeze({ ...BASE_ENTITIES, ...EXTRA_ENTITIES });

/**
 * Returns the discoverable semantic catalogue filtered/annotated with the
 * caller's granted scopes. Never exposes credentials or restricted schemas.
 */
function discoverBusinessData({ entity = null, module: modFilter = null, scopes = [] } = {}) {
  const scopeSet = new Set(Array.isArray(scopes) ? scopes : []);
  const entries = Object.values(ENTITIES)
    .filter((def) => (!entity || def.entity === entity))
    .filter((def) => (!modFilter || def.module.toLowerCase() === String(modFilter).toLowerCase()))
    .map((def) => ({
      entity: def.entity,
      module: def.module,
      description: def.description,
      primaryKey: def.primaryKey,
      requiredScope: def.requiredScope,
      authorized: scopeSet.has(def.requiredScope),
      defaultDateField: def.defaultDateField || null,
      supportedOperations: def.supportedOperations,
      fields: Object.entries(def.fields).map(([name, meta]) => ({
        name,
        type: meta.type,
        filterable: meta.filterable,
        sortable: meta.sortable,
        searchable: meta.searchable,
        aggregatable: meta.aggregatable,
        classification: meta.classification,
        ...(meta.description ? { description: meta.description } : {})
      })),
      restrictedFieldCount: Array.isArray(def.restrictedFields) ? def.restrictedFields.length : 0,
      relationships: Object.entries(def.relations || {}).map(([relName, rel]) => ({
        name: relName,
        targetEntity: rel.target,
        requiredScope: rel.requiredScope,
        authorized: scopeSet.has(rel.requiredScope),
        fields: Object.keys(rel.select)
      })),
      dateTimezone: 'Asia/Kolkata',
      currency: 'INR'
    }));

  return {
    catalogueVersion: '2.0.0',
    totalEntities: entries.length,
    authorizedEntities: entries.filter((e) => e.authorized).length,
    supportedFilterOperators: [
      'eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte',
      'between', 'within', 'contains', 'starts_with', 'is_null', 'is_not_null'
    ],
    supportedAggregations: ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'],
    supportedPeriodTokens: [
      'today', 'yesterday', 'tomorrow', 'last_3_days', 'last_7_days',
      'last_14_days', 'last_30_days', 'last_90_days', 'this_week',
      'previous_week', 'this_month', 'previous_month', 'all_time'
    ],
    securityPolicy: {
      readOnlyEnforced: true,
      arbitrarySqlAllowed: false,
      credentialsAndKycExcluded: true,
      businessUnitScoped: true
    },
    entities: entries
  };
}

function getEntityDef(entityName) {
  return Object.hasOwn(ENTITIES, entityName) ? ENTITIES[entityName] : null;
}

module.exports = { ENTITIES, ALL_OPS, discoverBusinessData, getEntityDef };
