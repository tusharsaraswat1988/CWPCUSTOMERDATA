/**
 * /api/v1/reports Domain Router (WS-B9.7 — Workstream D)
 *
 * Exposes POST /api/v1/reports/export for complete, bounded multi-page
 * streaming CSV exports across all 7 Reports Hub categories with D-17 RBAC
 * and SQL-level BU/City/Zone scope enforcement.
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const adminStepUpService = require('../../services/adminStepUpService');
const defaultReportsExportService = require('../../services/reportsExportService');
const defaultDb = require('../../db');

async function handleReportsRoute({ method, subPath, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }
  if (authContext.actorType !== 'admin') {
    return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const exportSvc = deps.reportsExportService || defaultReportsExportService;
  const db = deps.db || defaultDb;

  if (method === 'GET' && subPath === '/definitions') {
    orgScopeService.assertPermission(scope, 'org.read');
    const defs = Object.values(exportSvc.REPORT_EXPORT_SPECS)
      .filter((spec) => orgScopeService.evaluatePermission(scope, spec.permission).allowed)
      .map((spec) => ({
        id: spec.id,
        category: spec.category,
        title: spec.title,
        permission: spec.permission,
        supportsBu: Boolean(spec.buExpr || spec.isAggregate),
        supportsCity: Boolean(spec.cityExpr),
        supportsDateRange: Boolean(spec.dateExpr),
      }));
    return sendSuccess(res, { definitions: defs, maxRows: exportSvc.DEFAULT_MAX_ROWS, pageSize: exportSvc.DEFAULT_PAGE_SIZE });
  }

  if (method === 'POST' && subPath === '/export') {
    const rawBody = req ? await readJsonBody(req) : {};
    const body = orgScopeService.stripEscalationFields(rawBody);
    const stepCheck = await adminStepUpService.checkStepUpForRequest({
      req,
      authContext,
      actionKey: 'reports.bulk_export',
      targetResourceId: String(body.reportId || body.reportKey || body.report || 'export'),
      payload: body,
    });
    if (!stepCheck.ok) {
      return sendError(res, stepCheck.error, stepCheck.statusCode || 403, stepCheck.code || 'STEP_UP_REQUIRED', stepCheck.policy);
    }
    const format = String(body.format || 'csv').trim().toLowerCase();
    const result = await exportSvc.streamOrCollectReportExport({
      payload: body,
      scope,
      res: format === 'csv' ? res : null,
      db,
    });
    if (format === 'json') {
      return sendSuccess(res, result);
    }
    return true;
  }

  return false;
}

module.exports = {
  handleReportsRoute,
};
