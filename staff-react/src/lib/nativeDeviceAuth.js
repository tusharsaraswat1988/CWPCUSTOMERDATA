/**
 * Phase 4 — Native Android Device Security Integration Helper
 *
 * Bridges Capacitor CwpDeviceSecurityPlugin with canonical backend routes:
 *   POST /api/v1/auth/staff/devices/register
 *   POST /api/v1/auth/staff/devices/challenge
 *   POST /api/v1/auth/staff/devices/verify
 *
 * Security invariants:
 * - Private keys never leave Android Keystore and never enter JavaScript.
 * - Biometric unlock is strictly local convenience — never establishes server identity.
 * - Gracefully no-ops on Web/PWA where native plugins are absent.
 */
import { restStaffRequest } from './apiClient';
import { getNativePlugins, isNativeContainer } from './platform';

export async function registerAndVerifyNativeDevice({ appVersion = '1.0-dev' } = {}) {
  if (!isNativeContainer()) return { skipped: true, reason: 'web_platform' };
  const plugins = getNativePlugins();
  if (!plugins?.deviceSecurity) return { skipped: true, reason: 'plugin_unavailable' };

  const info = await plugins.deviceSecurity.getInstallationId();
  const keyInfo = await plugins.deviceSecurity.ensureDeviceKey();
  const risk = await plugins.deviceSecurity.getIntegrityRiskReport().catch(() => ({ integrityStatus: 'unverified' }));

  const reg = await restStaffRequest('/api/v1/auth/staff/devices/register', {
    method: 'POST',
    body: {
      deviceInstallationId: keyInfo.deviceInstallationId || info.deviceInstallationId,
      platform: info.platform || 'android',
      deviceModel: info.deviceModel || null,
      osVersion: info.osVersion || null,
      appVersion,
      publicKeySpki: keyInfo.publicKeySpki,
      keyStorageTier: keyInfo.keyStorageTier || 'android_keystore',
      integrityStatus: risk?.integrityStatus || 'unverified',
    },
    skipAuthRevokedHandler: true,
  });

  if (!reg?.deviceId) {
    return { verified: false, reason: 'registration_failed' };
  }

  const ch = await restStaffRequest('/api/v1/auth/staff/devices/challenge', {
    method: 'POST',
    body: { deviceId: reg.deviceId, purpose: 'auth' },
    skipAuthRevokedHandler: true,
  });

  const signed = await plugins.deviceSecurity.signChallenge({ challenge: ch.challenge });
  const ver = await restStaffRequest('/api/v1/auth/staff/devices/verify', {
    method: 'POST',
    body: {
      deviceId: reg.deviceId,
      challenge: ch.challenge,
      signatureBase64: signed.signatureBase64,
    },
    skipAuthRevokedHandler: true,
  });

  return {
    verified: Boolean(ver?.verified),
    deviceId: reg.deviceId,
    integrityStatus: ver?.integrityStatus || reg.integrityStatus || 'unverified',
  };
}

/** @param {{ title?: string, subtitle?: string }} [opts] */
export async function promptLocalBiometricUnlock({ title, subtitle } = {}) {
  const plugins = getNativePlugins();
  if (!isNativeContainer() || !plugins?.deviceSecurity) {
    return { available: false, authenticated: false, reason: 'web_platform' };
  }
  return plugins.deviceSecurity.authenticateBiometric({ title, subtitle });
}
