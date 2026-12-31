'use strict';

/**
 * Supplemental Semantic Entities (Phase 3 Full Schema Audit & Phase 5 Payroll).
 *
 * Extends services/biSemanticRegistry.js with every remaining legitimate business
 * entity discovered in the 173-object DB-DEV schema audit, including the
 * owner-only confidential payroll, advances, and compensation domain
 * (`bi.payroll.read`).
 *
 * Security, credential, auth, passkey, OAuth, and raw KYC tables remain
 * strictly excluded.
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

const EXTRA_ENTITIES = Object.freeze({
  // ── 8. Owner-Only Payroll, Advances & Compensation (bi.payroll.read) ─
  payroll_runs: {
    entity: 'payroll_runs',
    module: 'Payroll',
    description: 'Owner-only payroll run cycles, gross/deduction/net totals, approval and finalization status.',
    table: 'public.payroll_runs',
    alias: 'pr',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeWhere: 'pr.business_unit_id = $BU',
    defaultDateField: 'start_date',
    defaultSort: { field: 'start_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['source_hash'],
    fields: {
      id: f('pr.id', 'uuid'),
      period_code: f('pr.period_code', 'string', { searchable: true }),
      period_type: f('pr.period_type', 'string'),
      start_date: f('pr.start_date', 'date'),
      end_date: f('pr.end_date', 'date'),
      status: f('pr.status', 'string'),
      total_gross: f('pr.total_gross', 'currency', { classification: 'financial' }),
      total_deductions: f('pr.total_deductions', 'currency', { classification: 'financial' }),
      total_net_payable: f('pr.total_net_payable', 'currency', { classification: 'financial' }),
      total_settled: f('pr.total_settled', 'currency', { classification: 'financial' }),
      calculated_at: f('pr.calculated_at', 'timestamp'),
      approved_by: f('pr.approved_by', 'string'),
      approved_at: f('pr.approved_at', 'timestamp'),
      finalized_by: f('pr.finalized_by', 'string'),
      finalized_at: f('pr.finalized_at', 'timestamp'),
      reversal_reason: f('pr.reversal_reason', 'string'),
      created_at: f('pr.created_at', 'timestamp')
    }
  },

  payroll_items: {
    entity: 'payroll_items',
    module: 'Payroll',
    description: 'Owner-only payroll line items per staff member and earning/deduction component.',
    table: 'public.payroll_items',
    alias: 'pi',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeJoin: 'JOIN public.payroll_runs pi_pr ON pi_pr.id = pi.payroll_run_id',
    scopeWhere: 'pi_pr.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pi.id', 'uuid'),
      payroll_run_id: f('pi.payroll_run_id', 'uuid'),
      staff_id: f('pi.staff_id', 'uuid'),
      work_occurrence_id: f('pi.work_occurrence_id', 'uuid'),
      earning_component_code: f('pi.earning_component_code', 'string', { searchable: true }),
      earning_component_type: f('pi.earning_component_type', 'string'),
      description: f('pi.description', 'string', { searchable: true }),
      quantity: f('pi.quantity', 'number'),
      rate: f('pi.rate', 'currency', { classification: 'financial' }),
      amount: f('pi.amount', 'currency', { classification: 'financial' }),
      is_deduction: f('pi.is_deduction', 'boolean'),
      status: f('pi.status', 'string'),
      created_at: f('pi.created_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = pi.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } },
      payroll_run: { target: 'payroll_runs', table: 'public.payroll_runs', alias: 'rpr', on: 'rpr.id = pi.payroll_run_id', requiredScope: 'bi.payroll.read', select: { id: 'rpr.id', period_code: 'rpr.period_code', status: 'rpr.status' } }
    }
  },

  payroll_work_attributions: {
    entity: 'payroll_work_attributions',
    module: 'Payroll',
    description: 'Owner-only mapping between payroll earnings and source operational work records.',
    table: 'public.payroll_work_attributions',
    alias: 'pwa',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeJoin: 'JOIN public.payroll_runs pwa_pr ON pwa_pr.id = pwa.payroll_run_id',
    scopeWhere: 'pwa_pr.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pwa.id', 'uuid'),
      payroll_run_id: f('pwa.payroll_run_id', 'uuid'),
      payroll_item_id: f('pwa.payroll_item_id', 'uuid'),
      staff_id: f('pwa.staff_id', 'uuid'),
      source_table: f('pwa.source_table', 'string'),
      source_record_id: f('pwa.source_record_id', 'uuid'),
      amount: f('pwa.amount', 'currency', { classification: 'financial' }),
      status: f('pwa.status', 'string'),
      created_at: f('pwa.created_at', 'timestamp'),
      finalized_at: f('pwa.finalized_at', 'timestamp')
    }
  },

  staff_advances: {
    entity: 'staff_advances',
    module: 'Payroll',
    description: 'Owner-only staff salary advances, remaining balances, and recovery schedules.',
    table: 'public.staff_advances',
    alias: 'sadv',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeWhere: 'sadv.business_unit_id = $BU',
    defaultDateField: 'issued_date',
    defaultSort: { field: 'issued_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sadv.id', 'uuid'),
      staff_id: f('sadv.staff_id', 'uuid'),
      amount: f('sadv.amount', 'currency', { classification: 'financial' }),
      remaining_balance: f('sadv.remaining_balance', 'currency', { classification: 'financial' }),
      recovery_per_period: f('sadv.recovery_per_period', 'currency', { classification: 'financial' }),
      issued_date: f('sadv.issued_date', 'date'),
      status: f('sadv.status', 'string'),
      source_type: f('sadv.source_type', 'string'),
      source_note: f('sadv.source_note', 'string'),
      approved_by: f('sadv.approved_by', 'string'),
      created_at: f('sadv.created_at', 'timestamp')
    },
    relations: {
      staff: { target: 'staff', table: 'public.staff', alias: 'rs', on: 'rs.id = sadv.staff_id', requiredScope: 'bi.workforce.read', select: { id: 'rs.id', staff_code: 'rs.staff_code', name: 'rs.name' } }
    }
  },

  staff_advance_recoveries: {
    entity: 'staff_advance_recoveries',
    module: 'Payroll',
    description: 'Owner-only staff advance deductions recovered across payroll runs.',
    table: 'public.staff_advance_recoveries',
    alias: 'sar',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeJoin: 'JOIN public.staff_advances sar_a ON sar_a.id = sar.advance_id',
    scopeWhere: 'sar_a.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sar.id', 'uuid'),
      advance_id: f('sar.advance_id', 'uuid'),
      payroll_run_id: f('sar.payroll_run_id', 'uuid'),
      staff_id: f('sar.staff_id', 'uuid'),
      amount: f('sar.amount', 'currency', { classification: 'financial' }),
      status: f('sar.status', 'string'),
      reason: f('sar.reason', 'string'),
      created_at: f('sar.created_at', 'timestamp')
    }
  },

  staff_compensation_configs: {
    entity: 'staff_compensation_configs',
    module: 'Payroll',
    description: 'Owner-only active/historical staff compensation models (salary rates, per-unit rates, overtime).',
    table: 'public.staff_compensation_configs',
    alias: 'scc',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeWhere: 'scc.business_unit_id = $BU',
    defaultDateField: 'effective_from',
    defaultSort: { field: 'effective_from', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('scc.id', 'uuid'),
      staff_id: f('scc.staff_id', 'uuid'),
      designation_code: f('scc.designation_code', 'string'),
      rule_name: f('scc.rule_name', 'string', { searchable: true }),
      model_type: f('scc.model_type', 'string'),
      base_amount: f('scc.base_amount', 'currency', { classification: 'financial' }),
      per_unit_rate: f('scc.per_unit_rate', 'currency', { classification: 'financial' }),
      unit_type: f('scc.unit_type', 'string'),
      overtime_hourly_rate: f('scc.overtime_hourly_rate', 'currency', { classification: 'financial' }),
      effective_from: f('scc.effective_from', 'date'),
      effective_to: f('scc.effective_to', 'date'),
      version_number: f('scc.version_number', 'number'),
      is_active: f('scc.is_active', 'boolean'),
      created_at: f('scc.created_at', 'timestamp')
    }
  },

  salary_settlements: {
    entity: 'salary_settlements',
    module: 'Payroll',
    description: 'Owner-only salary payout records (bank account numbers and credentials strictly excluded).',
    table: 'public.salary_settlements',
    alias: 'sset',
    primaryKey: 'id',
    requiredScope: 'bi.payroll.read',
    scopeWhere: 'sset.business_unit_id = $BU',
    defaultDateField: 'payment_date',
    defaultSort: { field: 'payment_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['evidence_ref'],
    fields: {
      id: f('sset.id', 'uuid'),
      payroll_run_id: f('sset.payroll_run_id', 'uuid'),
      staff_id: f('sset.staff_id', 'uuid'),
      payment_method: f('sset.payment_method', 'string'),
      amount: f('sset.amount', 'currency', { classification: 'financial' }),
      payment_date: f('sset.payment_date', 'date'),
      reference_utr: f('sset.reference_utr', 'string', { searchable: true }),
      verification_status: f('sset.verification_status', 'string'),
      verified_by: f('sset.verified_by', 'string'),
      verified_at: f('sset.verified_at', 'timestamp'),
      notes: f('sset.notes', 'string'),
      created_at: f('sset.created_at', 'timestamp')
    }
  },

  // ── 9. Catalogue Add-ons, Consumables, Solar Quotes & Schedules ──────
  addons: {
    entity: 'addons',
    module: 'Catalogue',
    description: 'Global add-on services catalogue and pricing.',
    table: 'public.addons',
    alias: 'adn',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'TRUE',
    defaultWhere: ['adn.archived_at IS NULL'],
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('adn.id', 'uuid'),
      addon_code: f('adn.addon_code', 'string', { searchable: true }),
      name: f('adn.name', 'string', { searchable: true }),
      pricing_model: f('adn.pricing_model', 'string'),
      default_price: f('adn.default_price', 'currency', { classification: 'financial' }),
      price: f('adn.price', 'currency', { classification: 'financial' }),
      execution_mode: f('adn.execution_mode', 'string'),
      validity_days: f('adn.validity_days', 'number'),
      is_active: f('adn.is_active', 'boolean'),
      status: f('adn.status', 'string')
    }
  },

  booking_addons: {
    entity: 'booking_addons',
    module: 'Bookings',
    description: 'Add-ons purchased as part of customer bookings.',
    table: 'public.booking_addons',
    alias: 'ba',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.bookings ba_b ON ba_b.id = ba.booking_id',
    scopeWhere: 'ba_b.business_unit_id = $BU',
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ba.id', 'uuid'),
      booking_id: f('ba.booking_id', 'uuid'),
      addon_id: f('ba.addon_id', 'uuid'),
      quantity: f('ba.quantity', 'number'),
      unit_price: f('ba.unit_price', 'currency', { classification: 'financial' })
    }
  },

  service_job_addons: {
    entity: 'service_job_addons',
    module: 'Operations',
    description: 'Add-on execution status and completion records attached to service jobs.',
    table: 'public.service_job_addons',
    alias: 'sja',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.service_jobs sja_j ON sja_j.id = sja.job_id JOIN public.customers sja_c ON sja_c.id = sja_j.customer_id',
    scopeWhere: 'sja_c.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['proof_urls'],
    fields: {
      id: f('sja.id', 'uuid'),
      job_id: f('sja.job_id', 'uuid'),
      addon_id: f('sja.addon_id', 'uuid'),
      addon_name_snapshot: f('sja.addon_name_snapshot', 'string', { searchable: true }),
      execution_mode: f('sja.execution_mode', 'string'),
      is_required: f('sja.is_required', 'boolean'),
      status: f('sja.status', 'string'),
      completed_at: f('sja.completed_at', 'timestamp'),
      exception_reason: f('sja.exception_reason', 'string'),
      created_at: f('sja.created_at', 'timestamp')
    }
  },

  booking_consumables: {
    entity: 'booking_consumables',
    module: 'Entitlements',
    description: 'Recurring wash/service consumable balances and next due dates on bookings.',
    table: 'public.booking_consumables',
    alias: 'bc',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.bookings bc_b ON bc_b.id = bc.booking_id',
    scopeWhere: 'bc_b.business_unit_id = $BU',
    defaultDateField: 'next_due_date',
    defaultSort: { field: 'next_due_date', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('bc.id', 'uuid'),
      booking_id: f('bc.booking_id', 'uuid'),
      customer_id: f('bc.customer_id', 'uuid'),
      service_id: f('bc.service_id', 'uuid'),
      service_category: f('bc.service_category', 'string'),
      cadence_mode: f('bc.cadence_mode', 'string'),
      frequency: f('bc.frequency', 'string'),
      total_qty: f('bc.total_qty', 'number'),
      reserved_qty: f('bc.reserved_qty', 'number'),
      consumed_qty: f('bc.consumed_qty', 'number'),
      valid_from: f('bc.valid_from', 'date'),
      valid_until: f('bc.valid_until', 'date'),
      next_due_date: f('bc.next_due_date', 'date'),
      last_completed_at: f('bc.last_completed_at', 'timestamp'),
      status: f('bc.status', 'string')
    }
  },

  carry_forward_obligations: {
    entity: 'carry_forward_obligations',
    module: 'Operations',
    description: 'Missed/deferred service carry-forward obligations owed to customers.',
    table: 'public.carry_forward_obligations',
    alias: 'cfo',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.bookings cfo_b ON cfo_b.id = cfo.booking_id',
    scopeWhere: 'cfo_b.business_unit_id = $BU',
    defaultDateField: 'original_date',
    defaultSort: { field: 'original_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('cfo.id', 'uuid'),
      booking_id: f('cfo.booking_id', 'uuid'),
      original_date: f('cfo.original_date', 'date'),
      reason: f('cfo.reason', 'string'),
      status: f('cfo.status', 'string'),
      created_at: f('cfo.created_at', 'timestamp')
    }
  },

  solar_quotes: {
    entity: 'solar_quotes',
    module: 'Solar',
    description: 'Solar panel cleaning quotes, slab pricing, taxes, discounts, and conversion status.',
    table: 'public.solar_quotes',
    alias: 'sq',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'sq.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['pricing_hash'],
    fields: {
      id: f('sq.id', 'uuid'),
      quote_number: f('sq.quote_number', 'string', { searchable: true }),
      customer_id: f('sq.customer_id', 'uuid'),
      solar_installation_id: f('sq.solar_installation_id', 'uuid'),
      contract_id: f('sq.contract_id', 'uuid'),
      panel_count_snapshot: f('sq.panel_count_snapshot', 'number'),
      pricing_model: f('sq.pricing_model', 'string'),
      visit_count: f('sq.visit_count', 'number'),
      base_amount: f('sq.base_amount', 'currency', { classification: 'financial' }),
      addons_subtotal: f('sq.addons_subtotal', 'currency', { classification: 'financial' }),
      discount_amount: f('sq.discount_amount', 'currency', { classification: 'financial' }),
      taxable_subtotal: f('sq.taxable_subtotal', 'currency', { classification: 'financial' }),
      tax_amount: f('sq.tax_amount', 'currency', { classification: 'financial' }),
      total_amount: f('sq.total_amount', 'currency', { classification: 'financial' }),
      status: f('sq.status', 'string'),
      valid_until: f('sq.valid_until', 'date'),
      accepted_at: f('sq.accepted_at', 'timestamp'),
      created_at: f('sq.created_at', 'timestamp')
    }
  },

  contract_renewal_runs: {
    entity: 'contract_renewal_runs',
    module: 'Contracts',
    description: 'Automated contract renewal run history, billing cycles, statuses, and failures.',
    table: 'public.contract_renewal_runs',
    alias: 'crr',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeJoin: 'JOIN public.contracts crr_c ON crr_c.id = crr.parent_contract_id',
    scopeWhere: 'crr_c.business_unit_id = $BU',
    defaultDateField: 'scheduled_for_date',
    defaultSort: { field: 'scheduled_for_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('crr.id', 'uuid'),
      parent_contract_id: f('crr.parent_contract_id', 'uuid'),
      child_contract_id: f('crr.child_contract_id', 'uuid'),
      cycle_number: f('crr.cycle_number', 'number'),
      scheduled_for_date: f('crr.scheduled_for_date', 'date'),
      billing_cycle_start: f('crr.billing_cycle_start', 'date'),
      billing_cycle_end: f('crr.billing_cycle_end', 'date'),
      invoice_id: f('crr.invoice_id', 'uuid'),
      status: f('crr.status', 'string'),
      failure_code: f('crr.failure_code', 'string'),
      failure_message: f('crr.failure_message', 'string'),
      retry_count: f('crr.retry_count', 'number'),
      created_at: f('crr.created_at', 'timestamp')
    }
  },

  operational_closures: {
    entity: 'operational_closures',
    module: 'Operations',
    description: 'Configured holidays, blackouts, and special working days.',
    table: 'public.operational_closures',
    alias: 'oc',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: '(oc.business_unit_id = $BU OR oc.business_unit_id IS NULL)',
    defaultDateField: 'start_date',
    defaultSort: { field: 'start_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('oc.id', 'uuid'),
      closure_name: f('oc.closure_name', 'string', { searchable: true }),
      closure_type: f('oc.closure_type', 'string'),
      closure_policy: f('oc.closure_policy', 'string'),
      is_special_working_day: f('oc.is_special_working_day', 'boolean'),
      status: f('oc.status', 'string'),
      start_date: f('oc.start_date', 'date'),
      end_date: f('oc.end_date', 'date'),
      reason: f('oc.reason', 'string'),
      created_at: f('oc.created_at', 'timestamp')
    }
  },

  // ── 10. Workforce Shifts, Tracking, Geofences & Training ─────────────
  shift_definitions: {
    entity: 'shift_definitions',
    module: 'Workforce',
    description: 'Configured staff shift timings, grace periods, and full/half day thresholds.',
    table: 'public.shift_definitions',
    alias: 'sd',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeWhere: '(sd.business_unit_id = $BU OR sd.business_unit_id IS NULL)',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sd.id', 'uuid'),
      code: f('sd.code', 'string', { searchable: true }),
      name: f('sd.name', 'string', { searchable: true }),
      start_time: f('sd.start_time', 'string'),
      end_time: f('sd.end_time', 'string'),
      grace_late_minutes: f('sd.grace_late_minutes', 'number'),
      early_departure_minutes: f('sd.early_departure_minutes', 'number'),
      half_day_hours: f('sd.half_day_hours', 'number'),
      full_day_hours: f('sd.full_day_hours', 'number'),
      break_duration_minutes: f('sd.break_duration_minutes', 'number'),
      is_overnight: f('sd.is_overnight', 'boolean'),
      is_active: f('sd.is_active', 'boolean')
    }
  },

  attendance_geofences: {
    entity: 'attendance_geofences',
    module: 'Workforce',
    description: 'Authorized attendance check-in/check-out geofence zones and radius thresholds.',
    table: 'public.attendance_geofences',
    alias: 'ag',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeWhere: '(ag.business_unit_id = $BU OR ag.business_unit_id IS NULL)',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ag.id', 'uuid'),
      name: f('ag.name', 'string', { searchable: true }),
      site_label: f('ag.site_label', 'string'),
      latitude: f('ag.latitude', 'number'),
      longitude: f('ag.longitude', 'number'),
      radius_meters: f('ag.radius_meters', 'number'),
      max_accuracy_meters: f('ag.max_accuracy_meters', 'number'),
      applies_to_checkin: f('ag.applies_to_checkin', 'boolean'),
      applies_to_checkout: f('ag.applies_to_checkout', 'boolean'),
      status: f('ag.status', 'string'),
      version: f('ag.version', 'number')
    }
  },

  attendance_correction_requests: {
    entity: 'attendance_correction_requests',
    module: 'Workforce',
    description: 'Staff attendance correction requests and admin review statuses.',
    table: 'public.attendance_correction_requests',
    alias: 'acr',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeJoin: 'JOIN public.staff acr_s ON acr_s.id = acr.staff_id',
    scopeWhere: 'acr_s.business_unit_id = $BU',
    defaultDateField: 'attendance_date',
    defaultSort: { field: 'attendance_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('acr.id', 'uuid'),
      staff_id: f('acr.staff_id', 'uuid'),
      attendance_date: f('acr.attendance_date', 'date'),
      requested_status: f('acr.requested_status', 'string'),
      requested_checkin_at: f('acr.requested_checkin_at', 'timestamp'),
      requested_checkout_at: f('acr.requested_checkout_at', 'timestamp'),
      reason: f('acr.reason', 'string'),
      status: f('acr.status', 'string'),
      reviewed_by: f('acr.reviewed_by', 'string'),
      reviewed_at: f('acr.reviewed_at', 'timestamp'),
      created_at: f('acr.created_at', 'timestamp')
    }
  },

  staff_tracking_current: {
    entity: 'staff_tracking_current',
    module: 'Exceptions',
    description: 'Latest operational location, status, distance, and connectivity for active staff (device IDs strictly excluded).',
    table: 'public.staff_tracking_current',
    alias: 'stc',
    primaryKey: 'staff_id',
    requiredScope: 'bi.exceptions.read',
    scopeJoin: 'JOIN public.staff stc_s ON stc_s.id = stc.staff_id',
    scopeWhere: 'stc_s.business_unit_id = $BU',
    defaultDateField: 'tracking_date',
    defaultSort: { field: 'last_seen_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['device_id', 'previous_device_id'],
    fields: {
      staff_id: f('stc.staff_id', 'uuid'),
      last_latitude: f('stc.last_latitude', 'number'),
      last_longitude: f('stc.last_longitude', 'number'),
      last_accuracy: f('stc.last_accuracy', 'number'),
      battery_level: f('stc.battery_level', 'number'),
      is_charging: f('stc.is_charging', 'boolean'),
      last_seen_at: f('stc.last_seen_at', 'timestamp'),
      current_status: f('stc.current_status', 'string'),
      today_distance_meters: f('stc.today_distance_meters', 'number'),
      tracking_date: f('stc.tracking_date', 'date'),
      connectivity_status: f('stc.connectivity_status', 'string'),
      accuracy_tier: f('stc.accuracy_tier', 'string'),
      app_version: f('stc.app_version', 'string')
    }
  },

  staff_stoppages: {
    entity: 'staff_stoppages',
    module: 'Exceptions',
    description: 'Detected field staff dwell/stoppage durations and matched customer locations.',
    table: 'public.staff_stoppages',
    alias: 'ssp',
    primaryKey: 'id',
    requiredScope: 'bi.exceptions.read',
    scopeJoin: 'JOIN public.staff ssp_s ON ssp_s.id = ssp.staff_id',
    scopeWhere: 'ssp_s.business_unit_id = $BU',
    defaultDateField: 'stoppage_date',
    defaultSort: { field: 'arrived_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ssp.id', 'uuid'),
      staff_id: f('ssp.staff_id', 'uuid'),
      matched_customer_id: f('ssp.matched_customer_id', 'uuid'),
      address_text: f('ssp.address_text', 'string'),
      arrived_at: f('ssp.arrived_at', 'timestamp'),
      departed_at: f('ssp.departed_at', 'timestamp'),
      dwell_minutes: f('ssp.dwell_minutes', 'number'),
      is_active: f('ssp.is_active', 'boolean'),
      stoppage_date: f('ssp.stoppage_date', 'date')
    }
  },

  training_sessions: {
    entity: 'training_sessions',
    module: 'Workforce',
    description: 'Scheduled staff training sessions and pay treatment.',
    table: 'public.training_sessions',
    alias: 'ts',
    primaryKey: 'id',
    requiredScope: 'bi.workforce.read',
    scopeWhere: 'ts.business_unit_id = $BU',
    defaultDateField: 'training_date',
    defaultSort: { field: 'training_date', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('ts.id', 'uuid'),
      title: f('ts.title', 'string', { searchable: true }),
      training_date: f('ts.training_date', 'date'),
      start_time: f('ts.start_time', 'string'),
      end_time: f('ts.end_time', 'string'),
      pay_treatment: f('ts.pay_treatment', 'string'),
      stipend_amount: f('ts.stipend_amount', 'currency', { classification: 'financial' }),
      created_at: f('ts.created_at', 'timestamp')
    }
  },

  // ── 11. Finance Events, Receiving Accounts & Org Reference ───────────
  payment_verification_events: {
    entity: 'payment_verification_events',
    module: 'Finance',
    description: 'Audit trail of payment verification transitions (pending → confirmed/rejected/reversed).',
    table: 'public.payment_verification_events',
    alias: 'pve',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeJoin: 'JOIN public.payments pve_p ON pve_p.id = pve.payment_id',
    scopeWhere: 'pve_p.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pve.id', 'uuid'),
      payment_id: f('pve.payment_id', 'uuid'),
      event_type: f('pve.event_type', 'string'),
      previous_status: f('pve.previous_status', 'string'),
      new_status: f('pve.new_status', 'string'),
      reason: f('pve.reason', 'string'),
      actor: f('pve.actor', 'string'),
      created_at: f('pve.created_at', 'timestamp')
    }
  },

  payment_correction_events: {
    entity: 'payment_correction_events',
    module: 'Finance',
    description: 'Audit trail of payment date and receiving-account corrections.',
    table: 'public.payment_correction_events',
    alias: 'pce',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeJoin: 'JOIN public.payments pce_p ON pce_p.id = pce.payment_id',
    scopeWhere: 'pce_p.business_unit_id = $BU',
    defaultDateField: 'created_at',
    defaultSort: { field: 'created_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    fields: {
      id: f('pce.id', 'uuid'),
      payment_id: f('pce.payment_id', 'uuid'),
      event_type: f('pce.event_type', 'string'),
      effective_receiving_account_id: f('pce.effective_receiving_account_id', 'uuid'),
      effective_payment_date: f('pce.effective_payment_date', 'date'),
      reason: f('pce.reason', 'string'),
      actor: f('pce.actor', 'string'),
      created_at: f('pce.created_at', 'timestamp')
    }
  },

  receiving_accounts: {
    entity: 'receiving_accounts',
    module: 'Finance',
    description: 'Business receiving accounts metadata (raw account numbers/IFSC masked/excluded).',
    table: 'public.receiving_accounts',
    alias: 'ra',
    primaryKey: 'id',
    requiredScope: 'bi.finance.read',
    scopeWhere: 'ra.business_unit_id = $BU',
    defaultSort: { field: 'name', direction: 'asc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['account_identifier', 'ifsc_code'],
    fields: {
      id: f('ra.id', 'uuid'),
      name: f('ra.name', 'string', { searchable: true }),
      account_type: f('ra.account_type', 'string'),
      upi_id: f('ra.upi_id', 'string'),
      is_default: f('ra.is_default', 'boolean'),
      is_active: f('ra.is_active', 'boolean')
    }
  },

  business_units: {
    entity: 'business_units',
    module: 'Organization',
    description: 'Authorized business unit profile metadata.',
    table: 'public.business_units',
    alias: 'bu',
    primaryKey: 'id',
    requiredScope: 'bi.read',
    scopeWhere: 'bu.id = $BU',
    supportedOperations: ['count', 'list', 'get', 'detail'],
    fields: {
      id: f('bu.id', 'uuid'),
      code: f('bu.code', 'string'),
      name: f('bu.name', 'string'),
      city: f('bu.city', 'string'),
      state_name: f('bu.state_name', 'string'),
      legal_entity_name: f('bu.legal_entity_name', 'string'),
      gstin: f('bu.gstin', 'string'),
      is_active: f('bu.is_active', 'boolean')
    }
  },

  service_categories: {
    entity: 'service_categories',
    module: 'Catalogue',
    description: 'Canonical service categories (daily_cleaning, car_wash, solar).',
    table: 'public.service_categories',
    alias: 'sc',
    primaryKey: 'id',
    requiredScope: 'bi.read',
    scopeWhere: 'TRUE',
    supportedOperations: ['count', 'list', 'get'],
    fields: {
      id: f('sc.id', 'string'),
      display_name: f('sc.display_name', 'string'),
      description: f('sc.description', 'string'),
      is_active: f('sc.is_active', 'boolean')
    }
  },

  service_frequencies: {
    entity: 'service_frequencies',
    module: 'Catalogue',
    description: 'Configured service recurrence frequencies and missed/carry-forward policies.',
    table: 'public.service_frequencies',
    alias: 'sf',
    primaryKey: 'id',
    requiredScope: 'bi.ops.read',
    scopeWhere: 'TRUE',
    supportedOperations: ALL_OPS,
    fields: {
      id: f('sf.id', 'uuid'),
      code: f('sf.code', 'string', { searchable: true }),
      name: f('sf.name', 'string', { searchable: true }),
      frequency_type: f('sf.frequency_type', 'string'),
      interval_value: f('sf.interval_value', 'number'),
      interval_unit: f('sf.interval_unit', 'string'),
      missed_visit_policy: f('sf.missed_visit_policy', 'string'),
      carry_forward_policy: f('sf.carry_forward_policy', 'string'),
      is_active: f('sf.is_active', 'boolean')
    }
  },

  communication_conversations: {
    entity: 'communication_conversations',
    module: 'Communications',
    description: 'Customer communication threads (raw external address hashes strictly excluded).',
    table: 'public.communication_conversations',
    alias: 'cc',
    primaryKey: 'id',
    requiredScope: 'bi.crm.read',
    scopeWhere: 'cc.business_unit_id = $BU',
    defaultDateField: 'last_message_at',
    defaultSort: { field: 'last_message_at', direction: 'desc' },
    supportedOperations: ALL_OPS,
    restrictedFields: ['external_address_hash'],
    fields: {
      id: f('cc.id', 'uuid'),
      channel: f('cc.channel', 'string'),
      party_type: f('cc.party_type', 'string'),
      party_id: f('cc.party_id', 'uuid'),
      customer_name: f('cc.customer_name', 'string', { searchable: true }),
      external_address_masked: f('cc.external_address_masked', 'string'),
      subject: f('cc.subject', 'string', { searchable: true }),
      status: f('cc.status', 'string'),
      unread_count: f('cc.unread_count', 'number'),
      last_message_at: f('cc.last_message_at', 'timestamp'),
      created_at: f('cc.created_at', 'timestamp')
    }
  }
});

module.exports = { EXTRA_ENTITIES };
