/**
 * M2 Migration Script: Remove SEE service requires and replace usages with FEATURE_REMOVED responses.
 * Handles CRLF line endings by normalizing to LF before processing, then restoring CRLF.
 * Run: node scripts/m2_remove_see.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const serverPath = path.resolve(__dirname, '..', 'server.js');
// Read raw, normalize to LF
const rawSrc = fs.readFileSync(serverPath, 'utf8');
const hasCRLF = rawSrc.includes('\r\n');
let src = hasCRLF ? rawSrc.replace(/\r\n/g, '\n') : rawSrc;
const original = src;

const FEAT_REMOVED = `return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));`;

// ============================================================
// M2-A Step 1: Remove legacy require() lines
// ============================================================
const requireLines = [
  `const seeApiRouter = require('./services/seeApiRouter');\n`,
  `const seeCatalogueService = require('./services/seeCatalogueService');\n`,
  `const seeEntitlementService = require('./services/seeEntitlementService');\n`,
  `const seeExecutionService = require('./services/seeExecutionService');\n`,
  `const seeStaffCapabilityService = require('./services/seeStaffCapabilityService');\n`,
  `const serviceCatalog = require('./services/serviceCatalog');\n`,
  `const packageService = require('./services/packageService');\n`,
];

for (const line of requireLines) {
  if (src.includes(line)) {
    src = src.replace(line, '');
    console.log(`✓ Removed require: ${line.trim()}`);
  } else {
    console.warn(`⚠ NOT FOUND: ${line.trim()}`);
  }
}

// ============================================================
// Helper: replace a block between two anchor strings
// ============================================================
function replaceBlock(startAnchor, endAnchor, replacement, label) {
  const si = src.indexOf(startAnchor);
  if (si === -1) { console.warn(`⚠ START not found for: ${label}`); return; }
  const ei = src.indexOf(endAnchor, si + startAnchor.length);
  if (ei === -1) { console.warn(`⚠ END not found for: ${label}`); return; }
  const before = src.slice(0, si);
  const after = src.slice(ei + endAnchor.length);
  src = before + replacement + after;
  console.log(`✓ Replaced block: ${label}`);
}

// ============================================================
// M2-A Step 2: Replace /api/see/ router block
// ============================================================
replaceBlock(
  `  // =========================================================================\n  // SEE-01 REST API ROUTER (/api/see/*)\n  // =========================================================================\n  if (pathname.startsWith('/api/see/')) {\n    const handled = await seeApiRouter.handleSeeRequest(req, res, parsedUrl, {\n      extractAuthToken,\n      resolveAdminSession,\n      resolveStaffSession,\n      uploadImage: uploadToCloudinary,\n      broadcastSpecialJobChange: broadcastAuthoritativeSpecialJobEvent\n    });\n    if (handled === true || res.headersSent || res.writableEnded) return;\n  }`,
  `\n\n  // =========================================================================\n  // MAIN UI ROUTE`,
  `  // =========================================================================\n  // SEE-01 REST API ROUTER (/api/see/*) — REMOVED in BRD v1.0 rebuild\n  // =========================================================================\n  if (pathname.startsWith('/api/see/')) {\n    res.writeHead(404, { 'Content-Type': 'application/json' });\n    return res.end(JSON.stringify({ success: false, error: 'Feature removed in BRD v1.0 rebuild', code: 'FEATURE_REMOVED' }));\n  }\n\n  // =========================================================================\n  // MAIN UI ROUTE`,
  '/api/see/ router'
);

// ============================================================
// M2-A Step 3: assignSpecialJob - replace the entire isNeonConfigured SEE block
// The block starts at: if (isNeonConfigured()) {  const jd = payload.jobData
// and ends just before: const result = await adminService.assignSpecialJob
// Strategy: find the entire try block containing seeStaffCapabilityService.resolveStaffRecord(targetStaffId)
// ============================================================

// Find the start of the SEE block in assignSpecialJob
const assignSeeStart = `              resolvedStaff = await seeStaffCapabilityService.resolveStaffRecord(targetStaffId);`;
const assignSeeIdx = src.indexOf(assignSeeStart);
if (assignSeeIdx === -1) {
  console.warn('⚠ assignSpecialJob SEE block not found by resolveStaffRecord(targetStaffId)');
} else {
  // Walk backwards to find `if (isNeonConfigured()) {` before this point
  const lookback = src.slice(Math.max(0, assignSeeIdx - 2000), assignSeeIdx);
  const nbStart = lookback.lastIndexOf(`            if (isNeonConfigured()) {\n`);
  if (nbStart === -1) {
    console.warn('⚠ assignSpecialJob: could not find isNeonConfigured() opening');
  } else {
    const blockStart = Math.max(0, assignSeeIdx - 2000) + nbStart;
    // Find: const result = await adminService.assignSpecialJob after blockStart
    const assignEnd = `\n              const result = await adminService.assignSpecialJob`;
    const ei = src.indexOf(assignEnd, blockStart);
    if (ei === -1) {
      console.warn('⚠ assignSpecialJob: could not find adminService.assignSpecialJob end');
    } else {
      src = src.slice(0, blockStart) + `              const result = await adminService.assignSpecialJob` + src.slice(ei + assignEnd.length);
      console.log('✓ Replaced block: assignSpecialJob SEE isNeonConfigured block');
    }
  }
}

// ============================================================
// M2-A Step 4: reassignSpecialJob SEE block
// Find: if (jd.jobId) { const job = await repos.serviceJobs.findById(jd.jobId);
//   if (job && (await seeExecutionService.detectSeeManagedJob(job))) {
// and end: const result = await adminService.reassignSpecialJob
// ============================================================
replaceBlock(
  `              if (jd.jobId) {\n                const job = await repos.serviceJobs.findById(jd.jobId);\n                if (job && (await seeExecutionService.detectSeeManagedJob(job))) {`,
  `              const result = await adminService.reassignSpecialJob(jd, adminUser);`,
  `              const result = await adminService.reassignSpecialJob(jd, adminUser);`,
  'reassignSpecialJob SEE block'
);

// ============================================================
// M2-A Step 5: getServiceCatalog action block
// ============================================================
replaceBlock(
  `        // Public / Authenticated: Get Canonical Service Catalog (DB-driven when Neon is configured)\n        if (payload.action === 'getServiceCatalog') {`,
  `\n        // Public / Admin: Get Packages & Entitlements Catalog`,
  `        // getServiceCatalog — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'getServiceCatalog') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Public / Admin: Get Packages & Entitlements Catalog`,
  'getServiceCatalog action'
);

// ============================================================
// M2-A Step 6: getPackageCatalog action block
// ============================================================
replaceBlock(
  `        // Public / Admin: Get Packages & Entitlements Catalog (DB-driven when Neon is configured)\n        if (payload.action === 'getPackageCatalog') {`,
  `\n        // Admin: Get Packages for a Specific Customer`,
  `        // getPackageCatalog — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'getPackageCatalog') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Get Packages for a Specific Customer`,
  'getPackageCatalog action'
);

// ============================================================
// M2-A Step 7: getCustomerPackages action block
// ============================================================
replaceBlock(
  `        // Admin: Get Packages for a Specific Customer\n        if (payload.action === 'getCustomerPackages') {`,
  `\n        // Admin: Sell / Assign Package to Customer`,
  `        // getCustomerPackages — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'getCustomerPackages') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Sell / Assign Package to Customer`,
  'getCustomerPackages action'
);

// ============================================================
// M2-A Step 8: sellCustomerPackage action block
// ============================================================
replaceBlock(
  `        // Admin: Sell / Assign Package to Customer (Enforces admin auth & SEE routing)\n        if (payload.action === 'sellCustomerPackage') {`,
  `\n        // Admin: Redeem Package Entitlement`,
  `        // sellCustomerPackage — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'sellCustomerPackage') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Redeem Package Entitlement`,
  'sellCustomerPackage action'
);

// ============================================================
// M2-A Step 9: redeemPackageEntitlement action block
// ============================================================
replaceBlock(
  `        // Admin: Redeem Package Entitlement (Enforces admin auth & SEE routing)\n        if (payload.action === 'redeemPackageEntitlement') {`,
  `\n        // Admin: Cancel Customer Package`,
  `        // redeemPackageEntitlement — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'redeemPackageEntitlement') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Cancel Customer Package`,
  'redeemPackageEntitlement action'
);

// ============================================================
// M2-A Step 10: cancelCustomerPackage action block
// ============================================================
replaceBlock(
  `        // Admin: Cancel Customer Package\n        if (payload.action === 'cancelCustomerPackage') {`,
  `\n        // Admin: Get Package Redemption History`,
  `        // cancelCustomerPackage — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'cancelCustomerPackage') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Get Package Redemption History`,
  'cancelCustomerPackage action'
);

// ============================================================
// M2-A Step 11: getPackageRedemptionHistory action block
// ============================================================
replaceBlock(
  `        // Admin: Get Package Redemption History\n        if (payload.action === 'getPackageRedemptionHistory') {`,
  `\n        // Admin: Create Service Booking`,
  `        // getPackageRedemptionHistory — REMOVED in BRD v1.0 rebuild\n        if (payload.action === 'getPackageRedemptionHistory') {\n          res.writeHead(410, { 'Content-Type': 'application/json' });\n          ${FEAT_REMOVED}\n        }\n\n        // Admin: Create Service Booking`,
  'getPackageRedemptionHistory action'
);

// ============================================================
// M2-A Step 12: createServiceBooking - remove seeIntent SEE block
// Keep: const seeIntent = ..., the validation guards, and the bookingService.createBooking fallback
// Remove: the seeStaffCapabilityService.resolveStaffRecord + seeExecutionService.createCanonicalJob path
// ============================================================
replaceBlock(
  `            if (seeIntent && bookingData.serviceIdOrCode && bookingData.locationId) {\n              const targetStaffInput = bookingData.staffId || bookingData.assignedCleanerId || bookingData.assignedStaffId || null;\n              let resolvedStaff = null;\n              if (targetStaffInput && String(targetStaffInput).toLowerCase() !== 'unassigned') {\n                resolvedStaff = await seeStaffCapabilityService.resolveStaffRecord(targetStaffInput);\n                if (!resolvedStaff) {\n                  res.writeHead(400, { 'Content-Type': 'application/json' });\n                  return res.end(JSON.stringify({ success: false, error: \`Staff '\${targetStaffInput}' not found.\` }));\n                }\n              }\n              const job = await seeExecutionService.createCanonicalJob({\n                ...bookingData,\n                staffId: resolvedStaff ? resolvedStaff.id : null,\n                actor: adminUser\n              });\n              const fullJob = await repos.serviceJobs.findById(job.id);\n              const enrichedBooking = enrichJobForApi(fullJob || job, resolvedStaff);\n              invalidateLiveCustomersCache();\n              broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', { action: 'created', jobId: enrichedBooking.id });\n              res.writeHead(200, { 'Content-Type': 'application/json' });\n              return res.end(JSON.stringify({ success: true, booking: enrichedBooking, message: 'Booking created via SEE' }));\n            }\n            const result = await bookingService.createBooking(bookingData, adminUser);`,
  `\n            const rawBooking = result.job || result;`,
  `            const result = await bookingService.createBooking(bookingData, adminUser);\n            const rawBooking = result.job || result;`,
  'createServiceBooking SEE path'
);

// ============================================================
// M2-A Step 13: failServiceJob SEE block  
// Find the if(isNeonConfigured) block that calls seeExecutionService.detectSeeManagedJob
// inside the failServiceJob handler (before bookingService.failJob)
// ============================================================
replaceBlock(
  `            if (isNeonConfigured()) {\n              const existingJob = await repos.serviceJobs.findById(jobId);\n              if (existingJob && (await seeExecutionService.detectSeeManagedJob(existingJob))) {\n                const outcome = payload.outcome === 'no_show' ? 'no_show' : 'unable_to_complete';\n                const reason = payload.failureReason || payload.reason || outcome;\n                const remarks = payload.failureRemarks || payload.remarks || null;\n                const job = await seeExecutionService.terminateJobWithoutCompletion(jobId, outcome, {`,
  `\n            const result = await bookingService.failJob(jobId, {`,
  `\n            const result = await bookingService.failJob(jobId, {`,
  'failServiceJob SEE block'
);

// ============================================================
// M2-A Step 14: startSpecialJob SEE block
// ============================================================
replaceBlock(
  `            if (isNeonConfigured()) {\n              const existingJob = await repos.serviceJobs.findById(jobId);\n              if (existingJob && (await seeExecutionService.detectSeeManagedJob(existingJob))) {\n                let staffUuid = (staffSess && staffSess.staffId) || existingJob.staff_id || null;\n                if (!staffUuid && payload.staffId) {\n                  const sRec = await seeStaffCapabilityService.resolveStaffRecord(payload.staffId);\n                  staffUuid = sRec ? sRec.id : null;\n                }\n                await seeExecutionService.startExecution(jobId, staffUuid, {\n                  beforePhotos: beforePhotoUrls,\n                  startedAt\n                });\n                const refreshed = await repos.serviceJobs.findById(jobId);\n                startedJob = enrichJobForApi(refreshed);\n              }\n            }\n            if (!startedJob) {`,
  `\n              const startRes = await bookingService.startJob(jobId, {`,
  `\n            if (!startedJob) {`,
  'startSpecialJob SEE block'
);

// ============================================================
// M2-A Step 15: completeSpecialJob SEE block
// Find: if (isNeonConfigured()) {  const existingJob = ...
//         if (existingJob && (await seeExecutionService.detectSeeManagedJob(existingJob))) {
//           // Canonical SEE completion
// End at: const result = await bookingService.completeJob
// ============================================================
replaceBlock(
  `            if (isNeonConfigured()) {\n              const existingJob = await repos.serviceJobs.findById(jobId);\n              if (existingJob && (await seeExecutionService.detectSeeManagedJob(existingJob))) {\n                // Canonical SEE completion`,
  `\n            const result = await bookingService.completeJob(jobId, {`,
  `\n            const result = await bookingService.completeJob(jobId, {`,
  'completeSpecialJob SEE block'
);

// ============================================================
// M2-A Step 16: deleteSpecialJob SEE block inside transaction
// ============================================================
replaceBlock(
  `                if (await seeExecutionService.detectSeeManagedJob(existingJob, client)) {\n                  await seeExecutionService.releaseJobEntitlementReservations(existingJob, {\n                    outcome: 'cancelled',\n                    actor: adminSess.username || 'admin',\n                    reason: payload.reason || 'Deleted by admin'\n                  }, client);\n                }\n                await repos.serviceJobs.softDelete(jobId, client);`,
  `\n              });`,
  `                await repos.serviceJobs.softDelete(jobId, client);\n              });`,
  'deleteSpecialJob SEE block inside transaction'
);

// ============================================================
// M2-A Step 17: cancelSpecialJob SEE block
// ============================================================
replaceBlock(
  `            if (isNeonConfigured()) {\n              const existingJob = await repos.serviceJobs.findById(jobId);\n              if (existingJob && (await seeExecutionService.detectSeeManagedJob(existingJob))) {\n                const job = await seeExecutionService.terminateJobWithoutCompletion(jobId, 'cancelled', {`,
  `\n                const enriched = enrichJobForApi(job);`,
  ``,
  'cancelSpecialJob SEE detect+terminate block'
);

// ============================================================
// Final verification: check for remaining references
// ============================================================
const remaining = ['seeApiRouter', 'seeCatalogueService', 'seeEntitlementService', 'seeExecutionService', 'seeStaffCapabilityService'];
// serviceCatalog and packageService may appear in strings/comments - only flag variable usage
const remainingStrict = ['serviceCatalog\\.', 'packageService\\.'];
let clean = true;
for (const svc of remaining) {
  const count = (src.match(new RegExp(svc, 'g')) || []).length;
  if (count > 0) {
    console.warn(`⚠ Still ${count} references to ${svc} in output`);
    clean = false;
  } else {
    console.log(`✓ No remaining references to ${svc}`);
  }
}
for (const svc of remainingStrict) {
  const count = (src.match(new RegExp(svc, 'g')) || []).length;
  if (count > 0) {
    console.warn(`⚠ Still ${count} references to ${svc} in output`);
    clean = false;
  } else {
    console.log(`✓ No remaining references to ${svc}`);
  }
}

// Restore CRLF if needed and write
const out = hasCRLF ? src.replace(/\n/g, '\r\n') : src;
fs.writeFileSync(serverPath, out, 'utf8');
console.log(`\n✓ server.js written (${out.length} bytes, was ${rawSrc.length} bytes)`);
console.log(clean ? '\n✅ All SEE service references removed.' : '\n⚠ Some references remain — manual review needed.');
