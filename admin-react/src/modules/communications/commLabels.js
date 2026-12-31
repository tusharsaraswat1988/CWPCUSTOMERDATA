/**
 * Shared Business-Language & Compliance Helpers for CWP Communication Center.
 * Keeps technical codes, migration names, and internal DB enums out of normal Admin UI.
 */

export const CHANNEL_META = {
  whatsapp: { label: 'WhatsApp', shortLabel: 'WhatsApp', tone: 'success' },
  sms: { label: 'SMS', shortLabel: 'SMS', tone: 'info' },
  email: { label: 'Email', shortLabel: 'Email', tone: 'cyan' },
};

export const MESSAGE_TYPE_FALLBACK = {
  'otp.verification': 'OTP Verification',
  'otp.login': 'OTP Login',
  'otp.step_up': 'High-Security Verification OTP',
  'booking.confirmed': 'Booking Confirmed',
  'booking.rescheduled': 'Booking Rescheduled',
  'booking.cancelled': 'Booking Cancelled',
  'work.assigned': 'Work Assigned',
  'work.completed': 'Work Completed',
  'dcc.company_missed': 'Daily Cleaning Missed Alert',
  'solar.amc_visit_due': 'Solar AMC Visit Due',
  'package.expiring': 'Package Expiring Soon',
  'invoice.issued': 'Invoice Issued',
  'payment.received': 'Payment Received',
  'staff.attendance_exception': 'Staff Attendance Exception',
  'marketing.promo': 'Promotional Offer',
  'feedback.request': 'Service Feedback Request',
};

export const CATEGORY_LABELS = {
  security_otp: 'Security & Verification',
  transactional: 'Customer Updates & Billing',
  operational_alert: 'Operational Alerts',
  reminder: 'Reminders & Renewals',
  marketing: 'Promotions & Feedback',
};

export function getMessageTypeLabel(messageType, messageTypeMap = null) {
  if (!messageType) return 'Notification';
  if (messageTypeMap && messageTypeMap[messageType]?.display_name) {
    return messageTypeMap[messageType].display_name;
  }
  if (MESSAGE_TYPE_FALLBACK[messageType]) {
    return MESSAGE_TYPE_FALLBACK[messageType];
  }
  return String(messageType)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getChannelLabel(channel) {
  const key = String(channel || '').toLowerCase();
  return CHANNEL_META[key]?.label || String(channel || 'Channel').toUpperCase();
}

export const DELIVERY_STATUS_META = {
  queued: {
    label: 'Waiting to Send',
    tone: 'info',
    description: 'Queued and waiting for the next send cycle.',
  },
  claimed: {
    label: 'Waiting to Send',
    tone: 'info',
    description: 'Currently being handed over to the messaging provider.',
  },
  provider_accepted: {
    label: 'Accepted by Provider',
    tone: 'cyan',
    description: 'Provider accepted the request; awaiting final delivery confirmation.',
  },
  submitted: {
    label: 'Sent to Provider',
    tone: 'cyan',
    description: 'Sent to the provider network; final delivery receipt is still pending.',
  },
  delivered: {
    label: 'Delivered',
    tone: 'success',
    description: 'Confirmed delivered to the customer recipient.',
  },
  read: {
    label: 'Delivered',
    tone: 'success',
    description: 'Confirmed delivered to the customer recipient.',
  },
  failed: {
    label: 'Failed',
    tone: 'danger',
    description: 'Delivery failed. Review the explanation below to see if retry is available.',
  },
  dead_letter: {
    label: 'Failed — Automatic Processing Stopped',
    tone: 'danger',
    description: 'Automatic retries finished without delivery.',
  },
  receipt_unconfirmed: {
    label: 'Delivery Not Confirmed',
    tone: 'warning',
    description: 'Sent to the provider, but a final delivery receipt did not arrive in time.',
  },
  suppressed: {
    label: 'Suppressed',
    tone: 'warning',
    description: 'Not sent because of channel routing settings or customer consent preferences.',
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'neutral',
    description: 'Cancelled before delivery.',
  },
};

export function getDeliveryStatusMeta(status) {
  const key = String(status || '').toLowerCase();
  return (
    DELIVERY_STATUS_META[key] || {
      label: 'In Progress',
      tone: 'neutral',
      description: 'Status is updating.',
    }
  );
}

export function describeProviderVsDelivery(msg) {
  if (!msg) return { label: 'Pending', detail: 'Status pending.', tone: 'neutral' };
  const status = String(msg.status || '').toLowerCase();
  const acceptance = String(msg.provider_acceptance_state || '').toLowerCase();

  if (status === 'suppressed') {
    return {
      label: 'Not Sent (Policy / Consent)',
      detail: 'Blocked before reaching the external provider.',
      tone: 'warning',
    };
  }
  if (status === 'delivered' || status === 'read') {
    return {
      label: 'Confirmed Delivered',
      detail: 'Provider confirmed the message reached the recipient.',
      tone: 'success',
    };
  }
  if (status === 'receipt_unconfirmed') {
    return {
      label: 'Accepted, Receipt Missing',
      detail: 'Provider accepted the message, but final delivery confirmation was not received.',
      tone: 'warning',
    };
  }
  if (acceptance === 'accepted' && (status === 'provider_accepted' || status === 'submitted')) {
    return {
      label: 'Accepted, Awaiting Delivery',
      detail: 'Accepted by the provider; waiting for customer delivery confirmation.',
      tone: 'cyan',
    };
  }
  if (acceptance === 'uncertain') {
    return {
      label: 'Provider Response Timed Out',
      detail: 'Provider did not confirm acceptance in time; delivery state is uncertain.',
      tone: 'warning',
    };
  }
  if (acceptance === 'rejected' || status === 'failed' || status === 'dead_letter') {
    return {
      label: 'Rejected or Failed',
      detail: 'Message was not delivered by the provider.',
      tone: 'danger',
    };
  }
  return {
    label: 'Awaiting Provider Handover',
    detail: 'Not yet handed over to the external provider.',
    tone: 'info',
  };
}

const SUPPRESSION_MAP = {
  global_mandatory_deny: 'Blocked globally by an administrator emergency hold.',
  channel_disabled_in_routing_matrix: 'This channel is currently turned off in Delivery Channels & Routing.',
  marketing_opt_out: 'Customer opted out of promotional messages.',
  email_complaint: 'Suppressed because a previous promotional email was marked as spam.',
  email_bounced: 'Suppressed because the customer email address previously bounced.',
  consent_missing: 'Customer has not opted in to promotional messages.',
  channel_opt_out: 'Customer opted out of receiving messages on this channel.',
  otp_emergency_shutdown: 'Blocked because OTP Emergency Protection is currently active.',
  missing_destination_address: 'Customer does not have a valid phone number or email on file for this channel.',
  template_not_approved: 'No internally approved message template is available for this channel yet.',
};

export function describeSuppressionOrError(msg) {
  if (!msg) return null;
  if (msg.suppression_reason) {
    const key = String(msg.suppression_reason).toLowerCase();
    return SUPPRESSION_MAP[key] || 'Stopped by customer preference or channel delivery rules.';
  }
  const code = String(msg.error_code || '').toUpperCase();
  if (code === 'WORKER_LEASE_EXPIRED') {
    return 'Delivery processing took longer than expected and timed out.';
  }
  if (code.includes('TIMEOUT')) {
    return 'The messaging provider took too long to respond.';
  }
  if (code.includes('TEMPLATE') || code.includes('DLT')) {
    return 'Message template or regulatory registration is incomplete for this channel.';
  }
  if (msg.error_message) {
    const cleaned = String(msg.error_message)
      .replace(/\b[A-Z0-9_]{4,}\b/g, (tok) => (tok === 'SMS' || tok === 'OTP' || tok === 'DLT' || tok === 'CWP' ? tok : tok.toLowerCase().replace(/_/g, ' ')))
      .trim();
    return cleaned;
  }
  if (msg.status === 'failed' || msg.status === 'dead_letter') {
    return 'The provider could not deliver this message.';
  }
  return null;
}

export function describeRetryUnavailability(msg, canManualRetry) {
  if (!msg) return null;
  if (msg.status === 'dead_letter') {
    return 'Automatic retries are exhausted and processing has stopped.';
  }
  if (msg.status !== 'failed') {
    return null;
  }
  if (msg.message_category === 'security_otp' || msg.is_security_critical) {
    return 'Security OTP codes cannot be retried manually. Ask the customer to request a new code.';
  }
  if (!canManualRetry) {
    return 'Manual retry is restricted to Superadmin and Business Unit Admin roles.';
  }
  if (msg.has_retry_child) {
    return 'A retry attempt has already been created for this message.';
  }
  if (Number(msg.group_manual_retry_count || 0) >= 3) {
    return 'Maximum of 3 manual retries reached for this notification.';
  }
  return null;
}

export function describeLifecycleEvent(ev) {
  const type = String(ev?.event_type || '').toLowerCase();
  const after = getDeliveryStatusMeta(ev?.status_after).label;
  switch (type) {
    case 'queued':
      return 'Scheduled for delivery';
    case 'claimed':
      return 'Picked up for sending';
    case 'provider_accepted':
      return 'Accepted by messaging provider';
    case 'submitted':
      return 'Submitted to provider network';
    case 'delivered':
      return 'Confirmed delivered to recipient';
    case 'failed':
      return 'Delivery failed';
    case 'dead_letter':
      return 'Automatic retries exhausted — stopped';
    case 'retry_scheduled':
      return 'Automatic retry scheduled';
    case 'manual_retry_queued':
      return 'Manual retry queued by administrator';
    case 'suppressed':
      return 'Skipped due to routing or consent rules';
    case 'receipt_unconfirmed':
      return 'Delivery receipt window expired without confirmation';
    case 'reconciled':
      return `Verified with provider (${after})`;
    case 'read_ignored':
      return 'Email open signal ignored to protect customer privacy';
    case 'lease_recovered':
      return `Processing recovered (${after})`;
    default:
      return `Status updated to ${after}`;
  }
}

export function formatActorLabel(actor) {
  if (!actor) return 'System';
  const s = String(actor).trim();
  if (s === 'system_migration_086') return 'Initial System Setup';
  if (s === 'system' || s === 'communication_engine') return 'Messaging Service';
  if (s === 'receipt_monitor') return 'Delivery Monitor';
  if (s === 'worker_lease_recovery') return 'Queue Recovery';
  if (s.startsWith('webhook')) return 'Provider Delivery Feedback';
  if (s.startsWith('admin-manual:')) return s.replace('admin-manual:', '');
  return s;
}

/**
 * Computes strictly truthful internal vs external (WhatsApp BSP / Indian DLT) approvals.
 * Never invents approval IDs or claims external approval when not verified/configured.
 */
export function getTemplateApprovalBreakdown(template, environment = null) {
  const status = String(template?.approval_status || 'draft').toLowerCase();
  const channel = String(template?.channel || '').toLowerCase();

  const internalMap = {
    approved: { label: 'Approved (Internal)', tone: 'success' },
    pending_approval: { label: 'Pending', tone: 'warning' },
    draft: { label: 'Draft', tone: 'info' },
    rejected: { label: 'Rejected', tone: 'danger' },
    archived: { label: 'Archived', tone: 'neutral' },
  };
  const internal = internalMap[status] || { label: 'Draft', tone: 'info' };

  const waEnv = environment?.whatsapp || {};
  const smsEnv = environment?.sms || {};
  const emailEnv = environment?.email || {};

  let whatsapp = { label: 'Not Applicable', tone: 'neutral', ref: null, applicable: false };
  let dlt = { label: 'Not Applicable', tone: 'neutral', ref: null, applicable: false };
  let liveDispatchReady = false;
  let liveDispatchLabel = 'Not Ready for Live Dispatch';
  let liveDispatchReason = '';

  if (channel === 'whatsapp') {
    // A mapped Meta template name records external approval. Transport readiness
    // is separate and must never make an already-approved template look pending.
    const hasProviderRef = Boolean(template?.provider_template_id && String(template.provider_template_id).trim());
    const waLiveConfigured = Boolean(waEnv.liveEnabled && waEnv.providerKeyConfigured && waEnv.provider !== 'mock');

    whatsapp = hasProviderRef
      ? { label: 'Approved', tone: 'success', ref: template.provider_template_id, applicable: true }
      : { label: 'External Approval Pending', tone: 'warning', ref: null, applicable: true };

    if (status === 'rejected') {
      liveDispatchLabel = 'Not Usable (CWP Rejected)';
      liveDispatchReason = 'The template was rejected by CWP internal review.';
    } else if (!hasProviderRef) {
      liveDispatchLabel = 'Test / Mock Mode Only';
      liveDispatchReason = 'Waiting for the exact approved Meta template name to be recorded.';
    } else if (status !== 'approved') {
      liveDispatchLabel = 'Internal Approval Needed';
      liveDispatchReason = 'Meta approval is recorded; CWP internal approval is still required.';
    } else if (!waLiveConfigured) {
      liveDispatchLabel = 'WhatsApp Connection Not Ready';
      liveDispatchReason = 'Meta approval is recorded, but the WhatsApp live transport is not active.';
    } else {
      liveDispatchReady = true;
      liveDispatchLabel = 'Ready for Live WhatsApp';
      liveDispatchReason = 'Meta provider approval, CWP internal approval, and live transport are ready.';
    }
  } else if (channel === 'sms') {
    const hasProviderMsgId = Boolean(template?.provider_template_id && String(template.provider_template_id).trim());
    const hasDltRef = Boolean(template?.dlt_template_id && String(template.dlt_template_id).trim());
    const hasIdentity = Boolean(template?.dlt_sender_id && template?.dlt_identity_enabled && template?.dlt_identity_approval_status === 'approved');
    const isDltVerified = String(template?.dlt_verification_status || '').toLowerCase() === 'verified' || (hasProviderMsgId && hasIdentity);
    const localEnabled = template?.local_enabled !== false;
    const smsLiveConfigured = Boolean(
      smsEnv.liveEnabled && smsEnv.apiKeyConfigured
    );

    if (status === 'rejected') {
      dlt = { label: 'Rejected', tone: 'danger', ref: template.dlt_template_id || template.provider_template_id || null, applicable: true };
      liveDispatchLabel = 'Not Usable (Rejected)';
      liveDispatchReason = 'Template was rejected internally.';
    } else if (hasProviderMsgId && hasIdentity && isDltVerified) {
      dlt = {
        label: hasDltRef ? 'DLT Verified' : 'Verified (Msg ID)',
        tone: 'success',
        ref: hasDltRef ? template.dlt_template_id : `Msg #${template.provider_template_id}`,
        applicable: true,
      };
      if (status !== 'approved') {
        liveDispatchLabel = 'Internal Approval Needed';
        liveDispatchReason = 'Approve internally before live SMS sending.';
      } else if (!localEnabled) {
        liveDispatchLabel = 'Locally Disabled';
        liveDispatchReason = 'Enable this template to allow dispatch.';
      } else if (!smsLiveConfigured) {
        liveDispatchLabel = 'Sandbox / Key Pending';
        liveDispatchReason = hasDltRef
          ? 'Configure SMS_API_KEY and enable live SMS mode to dispatch.'
          : 'Full DLT Template ID optional for Fast2SMS Msg ID; live SMS currently disabled.';
      } else {
        liveDispatchReady = true;
        liveDispatchLabel = 'Ready for Live Fast2SMS';
        liveDispatchReason = 'Approved template, active DLT identity, and Fast2SMS live key are ready.';
      }
    } else {
      dlt = {
        label: 'External Approval Pending',
        tone: 'warning',
        ref: hasDltRef ? template.dlt_template_id : (hasProviderMsgId ? `Msg #${template.provider_template_id}` : null),
        applicable: true,
      };
      liveDispatchLabel = 'Test / Sandbox Only';
      liveDispatchReason = 'Requires approved DLT Sender Identity and Fast2SMS Message ID.';
    }
  } else if (channel === 'email') {
    const emailLiveConfigured = Boolean(emailEnv.liveEnabled && emailEnv.apiKeyConfigured && emailEnv.fromEmailConfigured);
    if (status === 'approved' && emailLiveConfigured) {
      liveDispatchReady = true;
      liveDispatchLabel = 'Ready for Live Email';
      liveDispatchReason = 'Internal approval and Email sender configuration are complete.';
    } else if (status === 'approved') {
      liveDispatchLabel = 'Test / Mock Mode Only';
      liveDispatchReason = 'Internally approved; live email sending is currently turned off.';
    } else {
      liveDispatchLabel = 'Internal Approval Needed';
      liveDispatchReason = 'Approve internally before email dispatch.';
    }
  }

  return {
    internal,
    whatsapp,
    dlt,
    liveDispatchReady,
    liveDispatchLabel,
    liveDispatchReason,
  };
}

export const CONVERSATION_STATUS_META = {
  open: { label: 'Open', tone: 'info' },
  assigned: { label: 'Assigned', tone: 'cyan' },
  pending_customer: { label: 'Waiting on Customer', tone: 'warning' },
  resolved: { label: 'Resolved', tone: 'success' },
  closed: { label: 'Closed', tone: 'neutral' },
};

export function getConversationStatusMeta(status) {
  const key = String(status || 'open').toLowerCase();
  return CONVERSATION_STATUS_META[key] || { label: 'Open', tone: 'info' };
}

export function formatConversationSender(msg) {
  if (!msg) return { label: 'Message', badge: null };
  if (msg.direction === 'internal_note') {
    return { label: msg.sender_label ? `${msg.sender_label} · Internal Note` : 'Internal Team Note', kind: 'note' };
  }
  if (msg.direction === 'inbound' || msg.sender_type === 'customer') {
    return { label: msg.sender_label || 'Customer', kind: 'inbound' };
  }
  return { label: msg.sender_label ? `${msg.sender_label} · Team Reply` : 'Team Reply', kind: 'outbound' };
}

export function formatScopeLabel(scopeLevel, buName, cityName) {
  if (scopeLevel === 'city') {
    return cityName ? `City: ${cityName}` : 'City Override';
  }
  if (scopeLevel === 'business_unit') {
    return buName ? `Business Unit: ${buName}` : 'Business Unit Override';
  }
  return 'Global Default';
}

export function formatCommAuditEntry(entry, messageTypeMap = null) {
  const action = String(entry?.action || '').toLowerCase();
  const after = entry?.after_state || {};
  const before = entry?.before_state || {};
  const actor = formatActorLabel(entry?.changed_by);

  if (entry?.sourceCategory === 'routing' || action.startsWith('routing_rule_')) {
    const mtName = getMessageTypeLabel(after.message_type || before.message_type, messageTypeMap);
    const scopeName = formatScopeLabel(after.scope_level || before.scope_level);
    if (action === 'routing_rule_deactivated') {
      return {
        category: 'Delivery Routing',
        tone: 'warning',
        summary: `Removed ${scopeName} override for ${mtName} (reverted to inherited rule)`,
        detail: after.reason || null,
        actor,
        createdAt: entry.created_at,
      };
    }
    if (after.global_mandatory_deny) {
      return {
        category: 'Delivery Routing',
        tone: 'danger',
        summary: `Global Emergency Block enabled for ${mtName}`,
        detail: after.reason || null,
        actor,
        createdAt: entry.created_at,
      };
    }
    const enabled = [];
    if (after.sms_enabled) enabled.push('SMS');
    if (after.whatsapp_enabled) enabled.push('WhatsApp');
    if (after.email_enabled) enabled.push('Email');
    const channelText = enabled.length > 0 ? `${enabled.join(', ')} enabled` : 'All channels turned off';
    const verb = action === 'routing_rule_created' ? 'Delivery rule created' : 'Delivery rule updated';
    return {
      category: 'Delivery Routing',
      tone: 'info',
      summary: `${verb} for ${mtName} (${scopeName}): ${channelText}`,
      detail: after.reason || null,
      actor,
      createdAt: entry.created_at,
    };
  }

  if (entry?.sourceCategory === 'otp' || action.includes('otp_emergency_shutdown')) {
    const enabled = action.includes('enabled');
    return {
      category: 'OTP Security',
      tone: enabled ? 'danger' : 'success',
      summary: enabled ? 'OTP Emergency Protection Activated' : 'OTP Emergency Protection Lifted',
      detail: after.shutdown_reason || null,
      actor,
      createdAt: entry.created_at,
    };
  }

  if (entry?.sourceCategory === 'consent' || action.includes('preference') || action.includes('email_')) {
    if (action === 'email_complaint_recorded') {
      return {
        category: 'Customer Consent',
        tone: 'danger',
        summary: 'Email spam complaint recorded — promotional messages stopped (transactional updates remain active)',
        detail: null,
        actor,
        createdAt: entry.created_at,
      };
    }
    if (action === 'email_bounce_recorded') {
      return {
        category: 'Customer Consent',
        tone: 'warning',
        summary: 'Email bounce recorded — email delivery flagged for review',
        detail: after.email_bounce_reason || null,
        actor,
        createdAt: entry.created_at,
      };
    }
    const optOut = Boolean(after.marketing_opt_out);
    const optIn = Boolean(after.marketing_opt_in);
    const mktText = optOut
      ? 'Marketing opted out (transactional updates remain active)'
      : optIn
        ? 'Marketing opted in'
        : 'Marketing not opted in';
    return {
      category: 'Customer Consent',
      tone: optOut ? 'warning' : 'info',
      summary: `${action === 'preference_created' ? 'Customer communication preferences created' : 'Customer communication preferences updated'} — ${mktText}`,
      detail: after.marketing_opt_out_reason || null,
      actor,
      createdAt: entry.created_at,
    };
  }

  return {
    category: 'Configuration',
    tone: 'neutral',
    summary: 'Communication setting updated',
    detail: null,
    actor,
    createdAt: entry.created_at,
  };
}
