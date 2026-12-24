import React from 'react';
import { Link } from 'wouter';
import { AppIcon } from './AppIcon';

export const WORKSPACE_GROUPS = {
  crm: [
    { id: 'customers', path: '/customers', label: 'Customers', icon: 'folder_shared' },
    { id: 'leads', path: '/leads', label: 'Leads & enquiries', icon: 'contact_mail' },
  ],
  catalogue: [
    { id: 'catalogue', path: '/catalogue', label: 'Services & add-ons', icon: 'cleaning_services' },
    { id: 'pricing', path: '/pricing', label: 'Packages & pricing', icon: 'inventory_2' },
    { id: 'solar', path: '/solar', label: 'Solar catalogue', icon: 'solar_power' },
  ],
};

export function WorkspaceNav({ group, activeId, canAccess }) {
  const items = (WORKSPACE_GROUPS[group] || []).filter((item) => canAccess(item.id));
  if (items.length < 2) return null;
  return (
    <nav className="cwp-workspace-nav" aria-label={group === 'crm' ? 'Customer workspaces' : 'Service catalogue workspaces'}>
      {items.map((item) => (
        <Link key={item.id} href={item.path} aria-current={item.id === activeId ? 'page' : undefined} className="cwp-workspace-link">
          <AppIcon name={item.icon} size={18} />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}
