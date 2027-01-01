import React, { useEffect, useState } from 'react';
import { AppIcon, Button, Dialog, Input, Select, StatusBadge, useToast } from './ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';

/**
 * Reusable Admin dialog for managing shared multi-asset contract vehicle memberships:
 *   - View active eligible vehicles & rotation order
 *   - Add an eligible registered vehicle (respecting max_eligible_assets)
 *   - Replace an active vehicle with another registered customer vehicle
 *   - Effective-dated removal of a vehicle (preserving execution history)
 */
export function SharedContractAssetsDialog({
  open,
  contract,
  customerVehicles = [],
  onClose,
  onChanged,
}) {
  const toast = useToast();
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState('add'); // add | replace | remove
  const [targetAssetId, setTargetAssetId] = useState('');
  const [oldAssetId, setOldAssetId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(() => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadAssets = async () => {
    if (!contract?.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await restRequest(`/api/v1/contracts/${encodeURIComponent(contract.id)}/assets`);
      setAssets(Array.isArray(res?.assets) ? res.assets : []);
    } catch (err) {
      setError(err?.message || 'Unable to load shared contract vehicles.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && contract?.id) {
      setAction('add');
      setTargetAssetId('');
      setOldAssetId('');
      setReason('');
      loadAssets();
    }
  }, [open, contract?.id]);

  const activeIds = new Set(assets.filter((a) => a.is_active !== false).map((a) => String(a.asset_id)));
  const availableToAdd = (customerVehicles || []).filter((v) => v.is_active !== false && !activeIds.has(String(v.id)));
  const maxAllowed = Number(contract?.max_eligible_assets || 2);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || !contract?.id) return;
    setError('');
    setSaving(true);
    try {
      if (action === 'add') {
        if (!targetAssetId) throw new Error('Select a vehicle to add.');
        await restRequest(`/api/v1/contracts/${encodeURIComponent(contract.id)}/assets`, {
          method: 'POST',
          body: { assetType: 'vehicle', assetId: targetAssetId, effectiveFrom: effectiveDate },
        });
        toast.success('Eligible vehicle added to shared package.');
      } else if (action === 'replace') {
        if (!oldAssetId || !targetAssetId) throw new Error('Select both existing and replacement vehicles.');
        if (reason.trim().length < 3) throw new Error('Enter a reason for replacement.');
        await restRequest(`/api/v1/contracts/${encodeURIComponent(contract.id)}/assets/replace`, {
          method: 'POST',
          body: { oldAssetId, newAssetId: targetAssetId, assetType: 'vehicle', effectiveDate, reason: reason.trim() },
        });
        toast.success('Eligible vehicle replaced with full history preserved.');
      } else if (action === 'remove') {
        if (!oldAssetId) throw new Error('Select a vehicle to remove.');
        if (reason.trim().length < 3) throw new Error('Enter a reason for removal.');
        await restRequest(`/api/v1/contracts/${encodeURIComponent(contract.id)}/assets/${encodeURIComponent(oldAssetId)}/remove`, {
          method: 'POST',
          body: { effectiveTo: effectiveDate, reason: reason.trim() },
        });
        toast.success('Eligible vehicle removed effective today.');
      }
      setReason('');
      setTargetAssetId('');
      setOldAssetId('');
      await loadAssets();
      onChanged?.();
    } catch (err) {
      setError(err?.message || 'Operation failed.');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !contract) return null;

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose?.()}
      title="Manage Shared Package Vehicles"
      subtitle={`${contract.package_name || 'Shared Package'} · ${contract.contract_number || ''} · ${assets.length}/${maxAllowed} vehicles`}
      size="md"
      footer={<Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>Close</Button>}
    >
      <div className="space-y-4 text-xs">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">Active Eligible Vehicles ({assets.length}/{maxAllowed})</span>
            <StatusBadge label={`Rotation: ${String(contract.rotation_policy || 'alternate_days').replace(/_/g, ' ')}`} tone="info" />
          </div>
          {loading ? (
            <p className="text-slate-500">Loading vehicles...</p>
          ) : assets.length === 0 ? (
            <p className="text-slate-500">No linked shared vehicles yet.</p>
          ) : (
            <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
              {assets.map((a) => (
                <div key={a.id} className="px-2.5 py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 font-mono">#{a.rotation_order} · {a.registration_no || 'Plate pending'}</span>
                    {a.car_model && <span className="ml-2 text-slate-500">{a.car_model}</span>}
                  </div>
                  <span className="text-[11px] text-slate-500">Since {formatIstDateDisplay(a.effective_from, { compact: true })}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}

        <div className="grid grid-cols-3 gap-1.5">
          {[
            { id: 'add', label: 'Add Vehicle' },
            { id: 'replace', label: 'Replace Vehicle' },
            { id: 'remove', label: 'Remove Vehicle' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => { setAction(m.id); setError(''); setTargetAssetId(''); setOldAssetId(''); }}
              className={`rounded-md border px-2.5 py-1.5 font-medium cursor-pointer ${
                action === m.id ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
          {(action === 'replace' || action === 'remove') && (
            <Select label="Existing Vehicle" required value={oldAssetId} onChange={(e) => setOldAssetId(e.target.value)}>
              <option value="">Select active vehicle</option>
              {assets.map((a) => (
                <option key={a.id} value={a.asset_id}>
                  #{a.rotation_order} · {a.registration_no || 'Plate pending'}{a.car_model ? ` · ${a.car_model}` : ''}
                </option>
              ))}
            </Select>
          )}
          {(action === 'add' || action === 'replace') && (
            <Select label={action === 'add' ? 'Vehicle to Add' : 'Replacement Vehicle'} required value={targetAssetId} onChange={(e) => setTargetAssetId(e.target.value)}>
              <option value="">Select customer vehicle</option>
              {availableToAdd.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.registration_no || 'Plate pending'}{v.car_model ? ` · ${v.car_model}` : ''}
                </option>
              ))}
            </Select>
          )}
          <Input label="Effective Date (IST)" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
          {(action === 'replace' || action === 'remove') && (
            <Input label="Reason" required placeholder="e.g., Vehicle sold / temporary garage repair" value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="primary" loading={saving} icon={action === 'remove' ? 'remove_circle' : 'save'}>
              {action === 'add' ? 'Add Vehicle' : action === 'replace' ? 'Replace Vehicle' : 'Remove Vehicle'}
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
