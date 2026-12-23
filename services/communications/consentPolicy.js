/**
 * CWP Communication Center — Canonical Category & Consent Policy
 *
 * Maps implemented `communication_message_types.message_category` values to
 * canonical domain categories and enforces consistent consent & compliance
 * evaluation across dispatch, worker pre-send recheck, and manual retry.
 *
 * Precedence:
 * 1. Global Mandatory Deny / Routing Matrix disabled (checked separately)
 * 2. OTP Emergency Shutdown (for security_otp)
 * 3. Destination address presence
 * 4. Category & compliance rules (COMM-D26, OTP-RETRY-01)
 * 5. Channel-specific opt-in flags (sms_opt_in, whatsapp_opt_in, email_opt_in)
 */
'use strict';

const CANONICAL_CATEGORY_MAP = Object.freeze({
  security_otp: Object.freeze({
    canonicalCategory: 'security_otp',
    isMarketing: false,
    respectsMarketingOptOut: false,
    respectsChannelOptOut: false,
  }),
  transactional: Object.freeze({
    canonicalCategory: 'transactional',
    isMarketing: false,
    respectsMarketingOptOut: false,
    respectsChannelOptOut: true,
  }),
  operational_alert: Object.freeze({
    canonicalCategory: 'operational',
    isMarketing: false,
    respectsMarketingOptOut: false,
    respectsChannelOptOut: true,
  }),
  reminder: Object.freeze({
    canonicalCategory: 'transactional',
    isMarketing: false,
    respectsMarketingOptOut: false,
    respectsChannelOptOut: true,
  }),
  marketing: Object.freeze({
    canonicalCategory: 'marketing',
    isMarketing: true,
    respectsMarketingOptOut: true,
    respectsChannelOptOut: true,
  }),
});

function evaluateChannelConsent({
  messageTypeRecord = {},
  channel,
  preference = null,
  destinationAddress = null,
  requireDestinationAddress = true,
}) {
  if (requireDestinationAddress && (!destinationAddress || !String(destinationAddress).trim())) {
    return { eligible: false, reason: 'missing_recipient_address' };
  }

  const rawCategory = String(messageTypeRecord.message_category || 'transactional');
  const mapped = CANONICAL_CATEGORY_MAP[rawCategory] || CANONICAL_CATEGORY_MAP.transactional;
  const isSecurity = rawCategory === 'security_otp' || Boolean(messageTypeRecord.is_security_critical);
  const isMarketing = mapped.isMarketing || Boolean(messageTypeRecord.respects_marketing_opt_out);

  // 1. Security OTP is never blocked by marketing consent, marketing opt-out, or promotional channel opt-out
  if (isSecurity) {
    return { eligible: true, reason: null };
  }

  // 2. Hard bounce check on email applies across non-security categories
  if (channel === 'email' && preference && preference.email_bounced) {
    return { eligible: false, reason: 'email_hard_bounced' };
  }

  // 3. Non-marketing categories (transactional, operational_alert -> operational, reminder -> transactional)
  if (!isMarketing) {
    if (preference) {
      if (rawCategory === 'transactional' && preference.transactional_eligible === false) {
        return { eligible: false, reason: 'transactional_disabled' };
      }
      if (channel === 'sms' && preference.sms_opt_in === false) {
        return { eligible: false, reason: 'channel_opt_out_sms' };
      }
      if (channel === 'whatsapp' && preference.whatsapp_opt_in === false) {
        return { eligible: false, reason: 'channel_opt_out_whatsapp' };
      }
      if (channel === 'email' && preference.email_opt_in === false) {
        return { eligible: false, reason: 'channel_opt_out_email' };
      }
    }
    return { eligible: true, reason: null };
  }

  // 4. Marketing category requires explicit opt-in and absence of opt-out, complaint, or channel opt-out
  if (!preference) {
    return { eligible: false, reason: 'marketing_consent_not_granted' };
  }
  if (channel === 'email' && preference.email_complaint_recorded) {
    return { eligible: false, reason: 'email_complaint_suppressed' };
  }
  if (preference.marketing_opt_out) {
    return { eligible: false, reason: 'marketing_opted_out' };
  }
  if (!preference.marketing_opt_in) {
    return { eligible: false, reason: 'marketing_consent_not_granted' };
  }
  if (channel === 'sms' && !preference.sms_opt_in) {
    return { eligible: false, reason: 'channel_opt_out_sms' };
  }
  if (channel === 'whatsapp' && !preference.whatsapp_opt_in) {
    return { eligible: false, reason: 'channel_opt_out_whatsapp' };
  }
  if (channel === 'email' && !preference.email_opt_in) {
    return { eligible: false, reason: 'channel_opt_out_email' };
  }

  return { eligible: true, reason: null };
}

module.exports = {
  CANONICAL_CATEGORY_MAP,
  evaluateChannelConsent,
};
