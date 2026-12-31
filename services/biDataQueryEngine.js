'use strict';

const { getEntityDef, ALL_OPS } = require('./biSemanticRegistry');
const { resolvePeriod, istTimestampBounds, buildReportEnvelope, toFiniteNumber } = require('./biDateUtils');
const { buildSignedUrl } = require('./biEvidenceAccessService');

const MAX_LIMIT = 200;
const EXPORT_MAX_LIMIT = 500;
const MAX_FILTERS = 15;
const MAX_INCLUDES = 5;
const MAX_GROUP_BY = 4;
const MAX_AGGREGATIONS = 8;
const ALLOWED_OPS = new Set(ALL_OPS);
const ALLOWED_FILTER_OPS = new Set([
  'eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte',
  'between', 'within', 'contains', 'starts_with', 'is_null', 'is_not_null'
]);
const ALLOWED_AGGS = new Set(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']);

function queryError(message, code = 'INVALID_QUERY', statusCode = 400) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function parseRelationField(fieldName, entityDef, authorizedScopes) {
  const parts = String(fieldName || '').split('.');
  if (parts.length > 2) {
    throw queryError(`Nested relationship depth > 1 is not permitted ('${fieldName}')`, 'INVALID_QUERY', 400);
  }
  const [relName, subName] = parts;
  if (!relName || !subName) return null;
  const rel = entityDef.relations && Object.hasOwn(entityDef.relations, relName)
    ? entityDef.relations[relName]
    : null;
  if (!rel) throw queryError(`Unknown relationship '${relName}' on entity '${entityDef.entity}'`);
  if (!authorizedScopes.has(rel.requiredScope)) {
    throw queryError(`Insufficient scope '${rel.requiredScope}' for relationship '${relName}'`, 'INSUFFICIENT_SCOPE', 403);
  }
  if (!Object.hasOwn(rel.select, subName)) {
    throw queryError(`Field '${subName}' is not exposed on relationship '${relName}'`);
  }
  return { relName, rel, subName, expr: rel.select[subName], outputKey: `${relName}.${subName}` };
}

function bindFieldExpr(fieldName, entityDef, authorizedScopes, joinedRels, { purpose = 'select' } = {}) {
  if (typeof fieldName !== 'string' || !fieldName.trim()) {
    throw queryError('Field name must be a non-empty string');
  }
  if (fieldName.includes('.')) {
    const rf = parseRelationField(fieldName, entityDef, authorizedScopes);
    joinedRels.add(rf.relName);
    return { expr: rf.expr, alias: rf.outputKey, type: 'string', meta: { filterable: true, sortable: true, searchable: true, aggregatable: false } };
  }
  if (!Object.hasOwn(entityDef.fields, fieldName)) {
    if (Array.isArray(entityDef.restrictedFields) && entityDef.restrictedFields.includes(fieldName)) {
      throw queryError(`Field '${fieldName}' on '${entityDef.entity}' is restricted and cannot be accessed`, 'RESTRICTED_FIELD', 403);
    }
    throw queryError(`Unknown field '${fieldName}' on entity '${entityDef.entity}'`);
  }
  const meta = entityDef.fields[fieldName];
  if (purpose === 'filter' && !meta.filterable) throw queryError(`Field '${fieldName}' is not filterable`);
  if (purpose === 'sort' && !meta.sortable) throw queryError(`Field '${fieldName}' is not sortable`);
  if (purpose === 'aggregate' && !meta.aggregatable) throw queryError(`Field '${fieldName}' is not aggregatable`);
  return { expr: meta.col, alias: fieldName, type: meta.type, meta };
}

function buildFilterCondition(filter, entityDef, authorizedScopes, joinedRels, params, now) {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    throw queryError('Each filter must be an object with field and operator');
  }
  const op = String(filter.operator || 'eq').trim().toLowerCase();
  if (!ALLOWED_FILTER_OPS.has(op)) throw queryError(`Unsupported filter operator '${op}'`);
  const fInfo = bindFieldExpr(filter.field, entityDef, authorizedScopes, joinedRels, { purpose: 'filter' });
  const push = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (op === 'is_null') return `${fInfo.expr} IS NULL`;
  if (op === 'is_not_null') return `${fInfo.expr} IS NOT NULL`;

  if (op === 'within') {
    const win = resolvePeriod(
      typeof filter.value === 'object' && filter.value !== null
        ? filter.value
        : { period: String(filter.value || '') },
      now
    );
    if (fInfo.type === 'timestamp') {
      const bounds = istTimestampBounds(win.from, win.to);
      return `(${fInfo.expr} >= ${push(bounds.startAt)}::timestamptz AND ${fInfo.expr} < ${push(bounds.endExclusiveAt)}::timestamptz)`;
    }
    return `(${fInfo.expr} >= ${push(win.from)}::date AND ${fInfo.expr} <= ${push(win.to)}::date)`;
  }

  if (op === 'between') {
    if (!Array.isArray(filter.value) || filter.value.length !== 2) {
      throw queryError(`Operator 'between' requires a 2-element array for '${filter.field}'`);
    }
    const [startVal, endVal] = filter.value;
    if (fInfo.type === 'timestamp') {
      // Allow YYYY-MM-DD shorthand in IST
      const s = /^\d{4}-\d{2}-\d{2}$/.test(String(startVal)) ? `${startVal}T00:00:00+05:30` : startVal;
      const e = /^\d{4}-\d{2}-\d{2}$/.test(String(endVal)) ? `${endVal}T23:59:59.999+05:30` : endVal;
      return `(${fInfo.expr} >= ${push(s)}::timestamptz AND ${fInfo.expr} <= ${push(e)}::timestamptz)`;
    }
    if (fInfo.type === 'date') {
      return `(${fInfo.expr} >= ${push(startVal)}::date AND ${fInfo.expr} <= ${push(endVal)}::date)`;
    }
    return `(${fInfo.expr} >= ${push(startVal)} AND ${fInfo.expr} <= ${push(endVal)})`;
  }

  if (op === 'in' || op === 'not_in') {
    if (!Array.isArray(filter.value) || filter.value.length === 0 || filter.value.length > 100) {
      throw queryError(`Operator '${op}' requires an array of 1 to 100 values`);
    }
    const sqlOp = op === 'in' ? '= ANY' : '<> ALL';
    const cast = fInfo.type === 'uuid' ? '::uuid[]' : (fInfo.type === 'number' || fInfo.type === 'currency') ? '::numeric[]' : '::text[]';
    return `${fInfo.expr} ${sqlOp}(${push(filter.value.map(String))}${cast})`;
  }

  if (op === 'contains') {
    if (typeof filter.value !== 'string' || filter.value.length > 120) {
      throw queryError(`Operator 'contains' requires a string value (max 120 chars)`);
    }
    return `strpos(lower(COALESCE(${fInfo.expr}::text, '')), lower(${push(filter.value)})) > 0`;
  }

  if (op === 'starts_with') {
    if (typeof filter.value !== 'string' || filter.value.length > 120) {
      throw queryError(`Operator 'starts_with' requires a string value (max 120 chars)`);
    }
    return `lower(COALESCE(${fInfo.expr}::text, '')) LIKE lower(${push(filter.value.replace(/[%_\\]/g, '\\$&') + '%')}) ESCAPE '\\'`;
  }

  const cmpMap = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
  const sqlCmp = cmpMap[op];
  if (filter.value === undefined || filter.value === null) {
    throw queryError(`Filter '${filter.field}' with operator '${op}' requires a non-null value`);
  }
  if (fInfo.type === 'date') {
    return `${fInfo.expr} ${sqlCmp} ${push(filter.value)}::date`;
  }
  if (fInfo.type === 'timestamp') {
    const val = /^\d{4}-\d{2}-\d{2}$/.test(String(filter.value))
      ? (op === 'lte' || op === 'lt' ? `${filter.value}T23:59:59.999+05:30` : `${filter.value}T00:00:00+05:30`)
      : filter.value;
    return `${fInfo.expr} ${sqlCmp} ${push(val)}::timestamptz`;
  }
  if (fInfo.type === 'boolean') {
    return `${fInfo.expr} ${sqlCmp} ${push(Boolean(filter.value))}::boolean`;
  }
  if (fInfo.type === 'number' || fInfo.type === 'currency') {
    const num = Number(filter.value);
    if (!Number.isFinite(num)) throw queryError(`Invalid numeric value for '${filter.field}'`);
    return `${fInfo.expr} ${sqlCmp} ${push(num)}::numeric`;
  }
  if (fInfo.type === 'uuid') {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(filter.value))) {
      throw queryError(`Invalid UUID for '${filter.field}'`);
    }
    return `${fInfo.expr} ${sqlCmp} ${push(String(filter.value))}::uuid`;
  }
  return `${fInfo.expr} ${sqlCmp} ${push(String(filter.value))}`;
}

function buildJoinSql(entityDef, joinedRels) {
  const parts = [];
  if (entityDef.scopeJoin) parts.push(entityDef.scopeJoin);
  for (const relName of joinedRels) {
    const rel = entityDef.relations[relName];
    parts.push(`LEFT JOIN ${rel.table} ${rel.alias} ON ${rel.on}`);
  }
  return parts.join('\n');
}

function safeLimitOffset(pagination, isExport = false) {
  const max = isExport ? EXPORT_MAX_LIMIT : MAX_LIMIT;
  const limit = pagination?.limit === undefined ? (isExport ? 200 : 50) : Number(pagination.limit);
  const offset = pagination?.offset === undefined ? 0 : Number(pagination.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) {
    throw queryError(`pagination.limit must be an integer between 1 and ${max}`);
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) {
    throw queryError('pagination.offset must be an integer between 0 and 100000');
  }
  return { limit, offset };
}

/**
 * Executes a validated universal business-data query inside an already open
 * read-only PostgreSQL transaction client.
 */
async function executeUniversalQuery(client, {
  businessUnitId,
  scopes = [],
  query = {},
  now = new Date(),
  traceId = null
}) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    throw queryError('Query payload must be a JSON object');
  }
  const entityDef = getEntityDef(query.entity);
  if (!entityDef) {
    throw queryError(`Unknown or restricted entity '${query.entity}'. Use cwp_discover_business_data to inspect available entities.`, 'UNKNOWN_ENTITY');
  }
  const operation = String(query.operation || 'list').trim().toLowerCase();
  if (!ALLOWED_OPS.has(operation)) {
    throw queryError(`Unsupported operation '${operation}'`);
  }
  if (!entityDef.supportedOperations.includes(operation)) {
    throw queryError(`Operation '${operation}' is not supported on entity '${entityDef.entity}'`);
  }
  const authorizedScopes = new Set(Array.isArray(scopes) ? scopes : []);
  if (!authorizedScopes.has(entityDef.requiredScope)) {
    throw queryError(
      `Insufficient scope '${entityDef.requiredScope}' to query entity '${entityDef.entity}'`,
      'INSUFFICIENT_SCOPE',
      403
    );
  }

  const params = [];
  const usesBu = entityDef.scopeWhere.includes('$BU');
  const scopeExpr = usesBu
    ? (() => { params.push(businessUnitId); return entityDef.scopeWhere.replace(/\$BU/g, `$${params.length}`); })()
    : entityDef.scopeWhere;
  const where = [scopeExpr, ...(entityDef.defaultWhere || [])];
  const joinedRels = new Set();

  // Optional `include` relationships (scope-verified!)
  // For `detail` and `relate` with no explicit include, auto-attach all authorized relations.
  let includes = Array.isArray(query.include) ? [...query.include] : [];
  if (includes.length === 0 && (operation === 'detail' || operation === 'relate') && entityDef.relations) {
    includes = Object.entries(entityDef.relations)
      .filter(([, rel]) => authorizedScopes.has(rel.requiredScope))
      .map(([name]) => name)
      .slice(0, MAX_INCLUDES);
  }
  if (includes.length > MAX_INCLUDES) throw queryError(`Maximum ${MAX_INCLUDES} included relationships allowed`);
  const includedSelects = [];
  for (const relName of includes) {
    const rel = entityDef.relations && Object.hasOwn(entityDef.relations, relName) ? entityDef.relations[relName] : null;
    if (!rel) throw queryError(`Unknown relationship '${relName}' on '${entityDef.entity}'`);
    if (!authorizedScopes.has(rel.requiredScope)) {
      throw queryError(`Insufficient scope '${rel.requiredScope}' to include '${relName}'`, 'INSUFFICIENT_SCOPE', 403);
    }
    joinedRels.add(relName);
    for (const [subKey, expr] of Object.entries(rel.select)) {
      includedSelects.push({ expr, alias: `${relName}.${subKey}` });
    }
  }

  // Meaningful preconditions per operation (avoid silent no-op aliases)
  if ((operation === 'get' || operation === 'detail') && query.id === undefined) {
    throw queryError(`Operation '${operation}' requires an explicit 'id' parameter`);
  }
  if (operation === 'filter' && (!Array.isArray(query.filters) || query.filters.length === 0) && !query.period && !query.from && !query.to) {
    throw queryError(`Operation 'filter' requires at least one filter or date window`);
  }
  if (operation === 'sort' && (!Array.isArray(query.sort) || query.sort.length === 0)) {
    throw queryError(`Operation 'sort' requires at least one sort specification`);
  }
  if (operation === 'evidence' && !authorizedScopes.has('bi.evidence.read')) {
    throw queryError(`Insufficient scope 'bi.evidence.read' for evidence retrieval`, 'INSUFFICIENT_SCOPE', 403);
  }

  // Optional `id` shortcut for get / detail
  if ((operation === 'get' || operation === 'detail') && query.id !== undefined) {
    const pkMeta = entityDef.fields[entityDef.primaryKey];
    const cast = pkMeta?.type === 'uuid' ? '::uuid' : pkMeta?.type === 'number' ? '::bigint' : '';
    params.push(String(query.id));
    where.push(`${entityDef.alias}.${entityDef.primaryKey} = $${params.length}${cast}`);
  }

  // Optional `search` text across entity searchable fields
  if (query.search !== undefined && query.search !== null && String(query.search).trim() !== '') {
    const needle = String(query.search).trim();
    if (needle.length > 120) throw queryError('search query must be <= 120 characters');
    const searchable = Object.values(entityDef.fields).filter((meta) => meta.searchable);
    if (searchable.length === 0) throw queryError(`Entity '${entityDef.entity}' has no searchable text fields`);
    params.push(needle);
    const pIdx = `$${params.length}`;
    where.push(`(${searchable.map((meta) => `strpos(lower(COALESCE(${meta.col}::text, '')), lower(${pIdx})) > 0`).join(' OR ')})`);
  }

  // Optional top-level period/from/to shorthand applied to defaultDateField
  let reportingPeriod = null;
  if (query.period || query.from || query.to) {
    if (!entityDef.defaultDateField) {
      throw queryError(`Entity '${entityDef.entity}' does not have a default date field; specify a filter explicitly.`);
    }
    reportingPeriod = resolvePeriod({ period: query.period, from: query.from, to: query.to }, now);
    const dfMeta = entityDef.fields[entityDef.defaultDateField];
    if (dfMeta.type === 'timestamp') {
      const bounds = istTimestampBounds(reportingPeriod.from, reportingPeriod.to);
      params.push(bounds.startAt, bounds.endExclusiveAt);
      where.push(`(${dfMeta.col} >= $${params.length - 1}::timestamptz AND ${dfMeta.col} < $${params.length}::timestamptz)`);
    } else {
      params.push(reportingPeriod.from, reportingPeriod.to);
      where.push(`(${dfMeta.col} >= $${params.length - 1}::date AND ${dfMeta.col} <= $${params.length}::date)`);
    }
  }

  // Explicit multi-condition filters
  const filters = Array.isArray(query.filters) ? query.filters : [];
  if (filters.length > MAX_FILTERS) throw queryError(`Maximum ${MAX_FILTERS} filters allowed`);
  for (const flt of filters) {
    where.push(buildFilterCondition(flt, entityDef, authorizedScopes, joinedRels, params, now));
  }

  const fromSql = `${entityDef.table} ${entityDef.alias}\n${buildJoinSql(entityDef, joinedRels)}`;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // ── COUNT ───────────────────────────────────────────────────────────
  if (operation === 'count') {
    const countFromSql = `${entityDef.table} ${entityDef.alias}\n${buildJoinSql(entityDef, joinedRels)}`;
    const r = await client.query(`SELECT COUNT(*)::integer AS total FROM ${countFromSql} ${whereSql}`, params);
    return buildReportEnvelope({
      reportType: `query.${entityDef.entity}.count`,
      reportingPeriod,
      summary: { entity: entityDef.entity, count: r.rows[0]?.total ?? 0 },
      records: [],
      traceId
    });
  }

  // ── GROUP / AGGREGATE / ANALYZE / COMPARE ───────────────────────────
  const groupBy = Array.isArray(query.groupBy) ? query.groupBy : [];
  const aggregations = Array.isArray(query.aggregations) ? query.aggregations : [];
  if (groupBy.length > MAX_GROUP_BY) throw queryError(`Maximum ${MAX_GROUP_BY} groupBy fields allowed`);
  if (aggregations.length > MAX_AGGREGATIONS) throw queryError(`Maximum ${MAX_AGGREGATIONS} aggregations allowed`);

  if (operation === 'group' || operation === 'aggregate' || operation === 'analyze' || (groupBy.length > 0 || aggregations.length > 0)) {
    const groupExprs = groupBy.map((gf) => bindFieldExpr(gf, entityDef, authorizedScopes, joinedRels, { purpose: 'filter' }));
    const selectParts = groupExprs.map((g) => `${g.expr} AS "${g.alias}"`);
    const aggDefs = aggregations.length > 0 ? aggregations : [{ fn: 'count', as: 'count' }];
    for (const a of aggDefs) {
      const fn = String(a?.fn || 'count').toLowerCase();
      if (!ALLOWED_AGGS.has(fn)) throw queryError(`Unsupported aggregation '${fn}'`);
      const outAlias = String(a?.as || `${fn}_${a?.field || 'rows'}`).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 60);
      if (fn === 'count' && (!a?.field || a.field === '*')) {
        selectParts.push(`COUNT(*)::integer AS "${outAlias}"`);
      } else {
        const purpose = (fn === 'count' || fn === 'count_distinct' || fn === 'min' || fn === 'max') ? 'filter' : 'aggregate';
        const fInfo = bindFieldExpr(a.field, entityDef, authorizedScopes, joinedRels, { purpose });
        if (fn === 'count') selectParts.push(`COUNT(${fInfo.expr})::integer AS "${outAlias}"`);
        else if (fn === 'count_distinct') selectParts.push(`COUNT(DISTINCT ${fInfo.expr})::integer AS "${outAlias}"`);
        else if (fn === 'sum') selectParts.push(`COALESCE(SUM(${fInfo.expr}), 0)::numeric AS "${outAlias}"`);
        else if (fn === 'avg') selectParts.push(`AVG(${fInfo.expr})::numeric AS "${outAlias}"`);
        else if (fn === 'min') selectParts.push(`MIN(${fInfo.expr}) AS "${outAlias}"`);
        else if (fn === 'max') selectParts.push(`MAX(${fInfo.expr}) AS "${outAlias}"`);
      }
    }
    const aggFromSql = `${entityDef.table} ${entityDef.alias}\n${buildJoinSql(entityDef, joinedRels)}`;
    const groupSql = groupExprs.length ? `GROUP BY ${groupExprs.map((_, idx) => idx + 1).join(', ')}` : '';
    const orderSql = groupExprs.length ? `ORDER BY ${selectParts.length} DESC` : '';
    const paging = safeLimitOffset(query.pagination, false);
    const aggSql = `SELECT ${selectParts.join(', ')} FROM ${aggFromSql} ${whereSql} ${groupSql} ${orderSql} LIMIT ${paging.limit} OFFSET ${paging.offset}`;
    const res = await client.query(aggSql, params);
    const normalizedRows = res.rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k, typeof v === 'string' && /^-?\d+\.\d+$/.test(v) ? toFiniteNumber(v, v) : v])
    ));
    let insights = null;
    if (operation === 'analyze' && normalizedRows.length > 0) {
      const metricKey = String(aggDefs[0]?.as || `${String(aggDefs[0]?.fn || 'count').toLowerCase()}_${aggDefs[0]?.field || 'rows'}`).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 60);
      const grandTotal = normalizedRows.reduce((acc, r) => acc + toFiniteNumber(r[metricKey], 0), 0);
      for (const r of normalizedRows) {
        r.sharePercent = grandTotal > 0 ? Math.round((toFiniteNumber(r[metricKey], 0) / grandTotal) * 1000) / 10 : null;
      }
      insights = { metric: metricKey, grandTotal, topGroup: normalizedRows[0] || null, bottomGroup: normalizedRows[normalizedRows.length - 1] || null };
    }
    return buildReportEnvelope({
      reportType: `query.${entityDef.entity}.${operation}`,
      reportingPeriod,
      summary: {
        entity: entityDef.entity,
        groupCount: normalizedRows.length,
        ...(insights ? { analysis: insights } : {}),
        ...(groupExprs.length === 0 && normalizedRows[0] ? normalizedRows[0] : {})
      },
      breakdowns: groupExprs.length > 0 ? { groupedBy: groupBy, groups: normalizedRows } : {},
      records: normalizedRows,
      pagination: { limit: paging.limit, offset: paging.offset, returned: normalizedRows.length, hasMore: normalizedRows.length === paging.limit },
      traceId
    });
  }

  // ── COMPARE (period vs previous period) ─────────────────────────────
  if (operation === 'compare') {
    if (!reportingPeriod || !entityDef.defaultDateField) {
      throw queryError(`Operation 'compare' requires period/from/to on an entity with a defaultDateField`);
    }
    const dfMeta = entityDef.fields[entityDef.defaultDateField];
    const spanDays = reportingPeriod.dayCount || 1;
    const prevTo = new Date(Date.parse(`${reportingPeriod.from}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10);
    const prevFrom = new Date(Date.parse(`${prevTo}T00:00:00.000Z`) - (spanDays - 1) * 86400000).toISOString().slice(0, 10);
    const prevRes = await executeUniversalQuery(client, {
      businessUnitId, scopes, now, traceId,
      query: { ...query, operation: 'count', from: prevFrom, to: prevTo, period: undefined }
    });
    const curRes = await client.query(`SELECT COUNT(*)::integer AS total FROM ${fromSql} ${whereSql}`, params);
    const current = curRes.rows[0]?.total ?? 0;
    const previous = prevRes.summary.count ?? 0;
    return buildReportEnvelope({
      reportType: `query.${entityDef.entity}.compare`,
      reportingPeriod,
      summary: {
        entity: entityDef.entity,
        currentCount: current,
        previousPeriod: { from: prevFrom, to: prevTo },
        previousCount: previous,
        delta: current - previous,
        deltaPercent: previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10
      },
      traceId
    });
  }

  // ── LIST / SEARCH / GET / DETAIL / FILTER / SORT / HISTORY / RELATE / DRILL_DOWN / EVIDENCE / EXPORT
  const requestedFields = Array.isArray(query.fields) && query.fields.length > 0
    ? query.fields
    : Object.keys(entityDef.fields);
  if (requestedFields.length > 60) throw queryError('Maximum 60 fields selectable per query');

  const selectItems = [];
  const seenAliases = new Set();
  for (const fieldName of requestedFields) {
    const fInfo = bindFieldExpr(fieldName, entityDef, authorizedScopes, joinedRels, { purpose: 'select' });
    if (!seenAliases.has(fInfo.alias)) {
      selectItems.push(`${fInfo.expr} AS "${fInfo.alias}"`);
      seenAliases.add(fInfo.alias);
    }
  }
  for (const inc of includedSelects) {
    if (!seenAliases.has(inc.alias)) {
      selectItems.push(`${inc.expr} AS "${inc.alias}"`);
      seenAliases.add(inc.alias);
    }
  }

  // Sorting
  const sortList = Array.isArray(query.sort) && query.sort.length > 0
    ? query.sort
    : (entityDef.defaultSort ? [entityDef.defaultSort] : []);
  if (sortList.length > 4) throw queryError('Maximum 4 sort clauses allowed');
  const orderParts = sortList.map((s) => {
    const fInfo = bindFieldExpr(s.field, entityDef, authorizedScopes, joinedRels, { purpose: 'sort' });
    const dir = String(s.direction || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    return `${fInfo.expr} ${dir} NULLS LAST`;
  });
  const orderSql = orderParts.length ? `ORDER BY ${orderParts.join(', ')}` : '';

  const paging = safeLimitOffset(query.pagination, operation === 'export');
  const finalFromSql = `${entityDef.table} ${entityDef.alias}\n${buildJoinSql(entityDef, joinedRels)}`;

  const countParams = [...params];
  const countRes = await client.query(`SELECT COUNT(*)::integer AS total FROM ${finalFromSql} ${whereSql}`, countParams);
  const totalCount = countRes.rows[0]?.total ?? 0;

  params.push(paging.limit, paging.offset);
  const dataSql = `SELECT ${selectItems.join(', ')} FROM ${finalFromSql} ${whereSql} ${orderSql} LIMIT $${params.length - 1} OFFSET $${params.length}`;
  const dataRes = await client.query(dataSql, params);
  const hasMore = paging.offset + dataRes.rows.length < totalCount;

  // Attach short-lived signed evidence access references when operation === 'evidence'
  let rows = dataRes.rows;
  if (operation === 'evidence') {
    const kindMap = {
      dcc_daily_jobs: (r) => r.has_photo ? [{ kind: 'dcc_photo', id: r.id }] : [],
      staff_attendance_logs: (r) => [
        ...(r.has_checkin_photo ? [{ kind: 'attendance_checkin', id: r.id }] : []),
        ...(r.has_checkout_photo ? [{ kind: 'attendance_checkout', id: r.id }] : [])
      ],
      service_evidence_records: (r) => r.id ? [{ kind: 'evidence_record', id: r.id }] : [],
      billing_documents: (r) => r.id ? [{ kind: 'billing_document', id: r.id }] : []
    };
    const resolver = kindMap[entityDef.entity];
    if (resolver) {
      rows = rows.map((row) => ({
        ...row,
        signedEvidence: resolver(row).map((item) => ({
          kind: item.kind,
          ...buildSignedUrl({ businessUnitId, kind: item.kind, recordId: item.id, index: 0 })
        }))
      }));
    }
  }

  return buildReportEnvelope({
    reportType: `query.${entityDef.entity}.${operation}`,
    reportingPeriod,
    summary: {
      entity: entityDef.entity,
      module: entityDef.module,
      totalMatchingRecords: totalCount,
      returnedRecords: rows.length,
      truncated: hasMore,
      ...(operation === 'get' || operation === 'detail' ? { found: rows.length > 0, autoIncludedRelations: includes } : {})
    },
    records: rows,
    pagination: {
      limit: paging.limit,
      offset: paging.offset,
      total: totalCount,
      returned: dataRes.rows.length,
      hasMore,
      nextOffset: hasMore ? paging.offset + dataRes.rows.length : null
    },
    dataQuality: {
      complete: true,
      warnings: hasMore ? [`Showing ${dataRes.rows.length} of ${totalCount} matching records. Request pagination.offset=${paging.offset + dataRes.rows.length} for more.`] : [],
      unavailableDomains: []
    },
    traceId
  });
}

module.exports = { executeUniversalQuery, MAX_LIMIT, EXPORT_MAX_LIMIT };
