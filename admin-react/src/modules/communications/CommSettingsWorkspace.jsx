import React, { useEffect, useMemo } from 'react';
import { AppIcon } from '../../components/ui';
import CommRoutingTab from './CommRoutingTab';
import CommTemplatesTab from './CommTemplatesTab';
import CommConsentTab from './CommConsentTab';
import CommOtpSecurityTab from './CommOtpSecurityTab';
import CommProviderConfigSection from './CommProviderConfigSection';
import CommAuditHistorySection from './CommAuditHistorySection';

export default function CommSettingsWorkspace({
  activeSection,
  onSectionChange,
  scopeBuId,
  scopeCityId,
  businessUnits,
  cities,
  environment,
  permissions,
}) {
  const sections = useMemo(() => {
    const list = [];
    if (permissions.canReadRouting) {
      list.push({
        id: 'routing',
        label: 'Delivery Channels & Routing',
        hint: 'Channel checkboxes & overrides',
        icon: 'alt_route',
      });
    }
    if (permissions.canReadTemplates) {
      list.push({
        id: 'templates',
        label: 'Message Templates & Approvals',
        hint: 'Internal, WhatsApp & DLT status',
        icon: 'description',
      });
    }
    if (permissions.canReadConsent) {
      list.push({
        id: 'consent',
        label: 'Customer Consent & Preferences',
        hint: 'Opt-in, opt-out & complaints',
        icon: 'verified_user',
      });
    }
    if (permissions.canReadOtpSecurity) {
      list.push({
        id: 'otp_security',
        label: 'OTP & Security',
        hint: 'Limits & emergency pause',
        icon: 'security',
      });
    }
    if (permissions.canReadDashboard) {
      list.push({
        id: 'providers',
        label: 'Provider Configuration',
        hint: 'Connection readiness & mode',
        icon: 'tune',
      });
    }
    if (permissions.canReadRouting || permissions.canReadConsent || permissions.canReadOtpSecurity) {
      list.push({
        id: 'audit',
        label: 'Configuration Audit History',
        hint: 'Who changed what and when',
        icon: 'history',
      });
    }
    return list;
  }, [permissions]);

  const resolvedSection = useMemo(() => {
    if (sections.some((s) => s.id === activeSection)) return activeSection;
    return sections[0]?.id || 'routing';
  }, [sections, activeSection]);

  useEffect(() => {
    if (resolvedSection && resolvedSection !== activeSection) {
      onSectionChange(resolvedSection);
    }
  }, [resolvedSection, activeSection, onSectionChange]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Settings Section Nav */}
      <aside aria-label="Communication Settings sections" className="lg:col-span-3">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2.5">
          <div className="px-2.5 py-2 mb-1">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Communication Settings
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              One-time setup, policies &amp; compliance
            </p>
          </div>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {sections.map((sec) => {
              const selected = sec.id === resolvedSection;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => onSectionChange(sec.id)}
                  aria-current={selected ? 'page' : undefined}
                  className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors shrink-0 lg:w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    selected
                      ? 'bg-[#0E141B] text-white'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <AppIcon
                    name={sec.icon}
                    size={18}
                    className={`mt-0.5 ${selected ? 'text-[#05EAF5]' : 'text-slate-400'}`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-snug whitespace-nowrap lg:whitespace-normal">
                      {sec.label}
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 hidden lg:block ${
                        selected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {sec.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Active Settings Panel */}
      <div className="lg:col-span-9 min-w-0">
        {resolvedSection === 'routing' && (
          <CommRoutingTab
            scopeBuId={scopeBuId}
            scopeCityId={scopeCityId}
            businessUnits={businessUnits}
            cities={cities}
            canWriteRouting={permissions.canWriteRouting}
          />
        )}
        {resolvedSection === 'templates' && (
          <CommTemplatesTab
            canWriteTemplates={permissions.canWriteTemplates}
            environment={environment}
          />
        )}
        {resolvedSection === 'consent' && (
          <CommConsentTab
            scopeBuId={scopeBuId}
            scopeCityId={scopeCityId}
            businessUnits={businessUnits}
            cities={cities}
            canWriteConsent={permissions.canWriteConsent}
          />
        )}
        {resolvedSection === 'otp_security' && (
          <CommOtpSecurityTab canManageOtpSecurity={permissions.canManageOtpSecurity} />
        )}
        {resolvedSection === 'providers' && (
          <CommProviderConfigSection
            environment={environment}
            canManageWorker={permissions.canManageWorker}
            isSuperadmin={permissions.isSuperadmin}
          />
        )}
        {resolvedSection === 'audit' && (
          <CommAuditHistorySection
            canReadRouting={permissions.canReadRouting}
            canReadConsent={permissions.canReadConsent}
            canReadOtpSecurity={permissions.canReadOtpSecurity}
          />
        )}
      </div>
    </div>
  );
}
