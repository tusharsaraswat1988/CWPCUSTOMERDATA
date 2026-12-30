/**
 * Centralized semantic chart & map series palette for CWP Admin Panel.
 * Ensures accessible contrast across Light and Dark modes instead of
 * scattering raw hex values across individual visualization components.
 */

export const CHART_SERIES = Object.freeze({
  completed: '#10B981',
  pending: '#06B6D4',
  inProgress: '#2563EB',
  unavailable: '#F59E0B',
  missed: '#E11D48',
  neutral: '#64748B',
  accent: '#05EAF5',
  navy: '#0E141B',
  carWash: '#0284C7',
  detailing: '#7C3AED',
  solar: '#D97706',
  dcc: '#059669',
});

export const MAP_MARKER_COLORS = Object.freeze({
  working: '#059669',
  on_the_way: '#2563EB',
  job_completed: '#0891B2',
  not_started: '#D97706',
  location_unavailable: '#64748B',
  stoppage_customer: '#2563EB',
  stoppage_general: '#475569',
  route_line: '#2563EB',
  gap_line: '#D97706',
  geofence_fill: '#05EAF5',
  geofence_stroke: '#0284C7',
});
