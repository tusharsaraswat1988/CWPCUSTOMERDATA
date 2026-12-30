/**
 * Barrel export for all 18 BRD v1.0 database repositories
 */

'use strict';

module.exports = {
  adminUsers: require('./adminUsersRepo'),
  adminSecurity: require('./adminSecurityRepo'),
  authSessions: require('./authSessionsRepo'),
  auditLogs: require('./auditLogsRepo'),
  customers: require('./customersRepo'),
  serviceLocations: require('./serviceLocationsRepo'),
  vehicles: require('./vehiclesRepo'),
  solarInstallations: require('./solarInstallationsRepo'),
  staff: require('./staffRepo'),
  staffAuth: require('./staffAuthRepo'),
  staffDevices: require('./staffDevicesRepo'),
  catalog: require('./catalogRepo'),
  bookings: require('./bookingsRepo'),
  payments: require('./paymentsRepo'),
  bookingConsumables: require('./bookingConsumablesRepo'),
  routes: require('./routesRepo'),
  dccDailyJobs: require('./dccDailyJobsRepo'),
  serviceJobs: require('./serviceJobsRepo'),
  staffTracking: require('./staffTrackingRepo'),
  staffAttendance: require('./staffAttendanceRepo'),
  jobApplications: require('./jobApplicationsRepo'),
  settings: require('./settingsRepo'),
  orgAccess: require('./orgAccessRepo'),
  authRateLimits: require('./authRateLimitsRepo'),
  jobExecutionLogs: require('./jobExecutionLogsRepo'),
  outbox: require('./outboxRepo'),
  entitlements: require('./entitlementsRepo'),
  catalogueEntitlementsPg: require('./catalogueEntitlementsPgRepo'),
  bookingCalendarPg: require('./bookingCalendarPgRepo'),
  contractsPg: require('./contractsPgRepo'),
  financeGstPg: require('./financeGstPgRepo'),
  workforcePayrollPg: require('./workforcePayrollPgRepo'),
  workforcePg: require('./workforcePgRepo'),
  notifications: require('./notificationsRepo'),
  communication: require('./communicationRepo'),
  otpChallenges: require('./otpChallengesRepo')
};
