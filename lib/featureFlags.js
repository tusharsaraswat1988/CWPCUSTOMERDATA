'use strict';

/**
 * Central Feature Flags for phased B2 rollout (all default OFF).
 */

function isTruthyFlag(val) {
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'on';
}

function isPriceBookEnforced(env = process.env) {
  return isTruthyFlag(env.CWP_PRICE_BOOK_ENFORCED);
}

function isGstInQuotesEnabled(env = process.env) {
  return isTruthyFlag(env.CWP_GST_IN_QUOTES);
}

module.exports = {
  isPriceBookEnforced,
  isGstInQuotesEnabled,
};
