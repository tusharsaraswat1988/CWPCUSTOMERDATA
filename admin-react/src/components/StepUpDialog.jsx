import React, { useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { restRequest } from '../lib/apiClient';
import { Button, Dialog, Input, AppIcon } from './ui';

/**
 * Reusable compact Step-Up Authorization dialog.
 * Binds verification to exact actionKey + targetResourceId + payload digest on the backend.
 */
export function StepUpDialog({
  open,
  onClose,
  onVerified,
  actionKey,
  targetResourceId = '',
  payload = {},
  title = 'Verify Sensitive Action',
  consequences = 'This high-impact operation requires fresh verification.',
  riskTier = '',
  ttlSeconds = 300,
  hasPasskey = false,
  hasTotp = false,
  allowPasswordFallback = true,
}) {
  const effectiveAllowPassword = allowPasswordFallback && riskTier !== 'R4' && !hasPasskey && !hasTotp;
  const [method, setMethod] = useState(hasPasskey ? 'passkey' : hasTotp ? 'totp' : 'password');
  const [totpCode, setTotpCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  async function handlePasskeyVerify() {
    setError('');
    setVerifying(true);
    try {
      const optData = await restRequest('/api/v1/auth/admin/passkeys/step-up/options', {
        method: 'POST',
        body: {},
        skipUnauthorizedHandler: true,
      });
      const assertion = await startAuthentication({ optionsJSON: optData.options });
      const res = await restRequest('/api/v1/auth/admin/step-up/verify', {
        method: 'POST',
        body: {
          actionKey,
          targetResourceId,
          payload,
          passkeyChallenge: optData.challenge,
          passkeyResponse: assertion,
        },
        skipUnauthorizedHandler: true,
      });
      if (res?.stepUpToken) {
        onVerified?.(res.stepUpToken, res);
        onClose?.();
      } else {
        setError('Could not complete step-up verification.');
      }
    } catch (err) {
      setError(err?.name === 'NotAllowedError' ? 'Passkey prompt cancelled.' : (err?.message || 'Passkey verification failed.'));
    } finally {
      setVerifying(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setVerifying(true);
    try {
      const body = { actionKey, targetResourceId, payload };
      if (method === 'totp') body.totpCode = totpCode.trim();
      else body.password = password;

      const res = await restRequest('/api/v1/auth/admin/step-up/verify', {
        method: 'POST',
        body,
        skipUnauthorizedHandler: true,
      });
      if (res?.stepUpToken) {
        setTotpCode('');
        setPassword('');
        onVerified?.(res.stepUpToken, res);
        onClose?.();
      } else {
        setError('Verification failed.');
      }
    } catch (err) {
      setError(err?.message || 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title={title} size="sm">
      <div className="space-y-3">
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AppIcon name="shield" size={16} className="mt-0.5 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="font-semibold">{actionKey}</p>
              {riskTier && (
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${riskTier === 'R4' ? 'bg-rose-200 text-rose-900' : 'bg-amber-200 text-amber-900'}`}>
                  {riskTier}
                </span>
              )}
              <span className="text-[10px] text-amber-700">Valid {Math.round((Number(ttlSeconds) || 300) / 60)}m</span>
            </div>
            {targetResourceId && <p className="text-amber-800 mt-0.5">Target: {targetResourceId}</p>}
            <p className="mt-1">{consequences}</p>
          </div>
        </div>

        {(hasPasskey || hasTotp) && (
          <div className="flex flex-wrap gap-1.5">
            {hasPasskey && (
              <Button size="xs" variant={method === 'passkey' ? 'primary' : 'secondary'} onClick={() => setMethod('passkey')}>
                Passkey
              </Button>
            )}
            {hasTotp && (
              <Button size="xs" variant={method === 'totp' ? 'primary' : 'secondary'} onClick={() => setMethod('totp')}>
                Authenticator
              </Button>
            )}
            {effectiveAllowPassword && (
              <Button size="xs" variant={method === 'password' ? 'primary' : 'secondary'} onClick={() => setMethod('password')}>
                Password
              </Button>
            )}
          </div>
        )}

        {error && (
          <div role="alert" className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}

        {method === 'passkey' ? (
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
            <Button type="button" variant="primary" size="sm" loading={verifying} onClick={handlePasskeyVerify}>
              Verify with Passkey
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            {method === 'totp' ? (
              <Input
                label="6-Digit Authenticator Code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
              />
            ) : (
              <Input
                label="Confirm Admin Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                required
                autoFocus
              />
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" loading={verifying}>
                Verify &amp; Continue
              </Button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
