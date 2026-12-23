/**
 * CWP Communication Center — Bilingual Template Renderer & Resolver
 */
'use strict';

function interpolateTemplate(templateStr, variables = {}) {
  if (!templateStr) return '';
  const vars = variables && typeof variables === 'object' ? variables : {};
  return String(templateStr).replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return '';
  });
}

function extractPlaceholders(templateStr) {
  if (!templateStr) return [];
  const found = new Set();
  const re = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(String(templateStr))) !== null) {
    found.add(m[1]);
  }
  return Array.from(found);
}

function renderTemplate({ subjectTemplate = null, bodyTemplate = '', variables = {} }) {
  return {
    subject: subjectTemplate ? interpolateTemplate(subjectTemplate, variables) : null,
    body: interpolateTemplate(bodyTemplate, variables),
    placeholders: Array.from(new Set([
      ...extractPlaceholders(subjectTemplate),
      ...extractPlaceholders(bodyTemplate),
    ])),
  };
}

module.exports = {
  interpolateTemplate,
  extractPlaceholders,
  renderTemplate,
};
