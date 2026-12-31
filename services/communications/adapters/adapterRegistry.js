/**
 * CWP Communication Center — Channel Adapter Registry
 *
 * Selects mock or configured provider adapter independently per channel.
 * Live providers are strictly gated off unless explicitly authorized & configured.
 */
'use strict';

const commEnvConfig = require('../../../lib/commEnvConfig');
const { createMockAdapter } = require('./mockAdapter');
const { createResendEmailAdapter } = require('./emailResendAdapter');
const { createWhatsappBspAdapter } = require('./whatsappBspAdapter');
const { createSmsDltAdapter } = require('./smsDltAdapter');

function createAdapterRegistry({ env = process.env, overrides = {} } = {}) {
  const defaultMocks = {
    sms: createMockAdapter('sms', { supportsStatusPolling: false }),
    whatsapp: createMockAdapter('whatsapp', { supportsStatusPolling: false }),
    email: createMockAdapter('email', { supportsStatusPolling: true }),
  };

  const liveAdapters = {
    sms: createSmsDltAdapter(env),
    whatsapp: createWhatsappBspAdapter(env),
    email: createResendEmailAdapter(env),
  };

  function resolveAdapter(channel, providerKeyOverride = null) {
    if (overrides && overrides[channel]) {
      return overrides[channel];
    }
    const cfg = commEnvConfig.readCommEnvConfig(env);
    if (providerKeyOverride && String(providerKeyOverride).startsWith('mock_')) {
      return defaultMocks[channel] || null;
    }
    if (channel === 'whatsapp' && providerKeyOverride === 'whatsapp_bsp') return liveAdapters.whatsapp;
    if (channel === 'sms' && (providerKeyOverride === 'fast2sms' || providerKeyOverride === 'sms_dlt')) return liveAdapters.sms;
    if (cfg.core.mockMode) {
      return defaultMocks[channel] || null;
    }
    if (channel === 'email') {
      return (cfg.email.liveEnabled && cfg.email.provider === 'resend') ? liveAdapters.email : defaultMocks.email;
    }
    if (channel === 'whatsapp') {
      return (cfg.whatsapp.liveEnabled && cfg.whatsapp.provider !== 'mock') ? liveAdapters.whatsapp : defaultMocks.whatsapp;
    }
    if (channel === 'sms') {
      return (cfg.sms.liveEnabled && cfg.sms.provider !== 'mock') ? liveAdapters.sms : defaultMocks.sms;
    }
    return null;
  }

  function resolveWebhookAdapter(channel, providerHint = null) {
    if (overrides && overrides[channel]) return overrides[channel];
    if (channel === 'whatsapp' && commEnvConfig.isSupportedWhatsappProvider(commEnvConfig.readCommEnvConfig(env).whatsapp.provider)) return liveAdapters.whatsapp;
    if (channel === 'email' && providerHint === 'resend') return liveAdapters.email;
    if (channel === 'whatsapp' && (providerHint === 'whatsapp_bsp' || (!providerHint && commEnvConfig.isSupportedWhatsappProvider(commEnvConfig.readCommEnvConfig(env).whatsapp.provider)))) return liveAdapters.whatsapp;
    if (channel === 'sms' && (providerHint === 'sms_dlt' || providerHint === 'fast2sms')) return liveAdapters.sms;
    return resolveAdapter(channel);
  }

  return {
    resolveAdapter,
    resolveWebhookAdapter,
    mockAdapters: defaultMocks,
    liveAdapters,
  };
}

module.exports = {
  createAdapterRegistry,
};
