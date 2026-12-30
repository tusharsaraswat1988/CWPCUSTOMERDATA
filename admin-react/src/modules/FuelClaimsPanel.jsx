import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, StatusBadge, statusToneFor, useToast } from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { useAuth } from '../lib/authContext';

export default function FuelClaimsPanel() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const canApproveFuel = hasPermission('workforce.fuel.approve');

  const fuelClaimsQuery = useQuery({
    queryKey: ['payrollFuelClaims'],
    queryFn: () => restRequest('/api/v1/payroll/fuel-claims').catch(() => ({ claims: [] })),
  });

  const fuelDecisionMutation = useMutation({
    mutationFn: ({ claimId, action, reason }) =>
      restRequest(`/api/v1/payroll/fuel-claims/${encodeURIComponent(claimId)}/${action}`, {
        method: 'POST',
        body: action === 'reject' ? { reason: reason || 'Rejected by admin' } : {},
      }),
    onSuccess: () => {
      toast.success('Fuel claim updated.');
      queryClient.invalidateQueries({ queryKey: ['payrollFuelClaims'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to update fuel claim.'),
  });

  const fuelClaims = fuelClaimsQuery.data?.claims || [];
  const d10PolicyConfigured = Boolean(fuelClaimsQuery.data?.d10PolicyConfigured);

  return (
    <Card
      title={d10PolicyConfigured ? 'Fuel Claims' : 'Fuel Claims (Policy Pending)'}
      subtitle={
        d10PolicyConfigured
          ? 'Review and approve verified staff fuel claims under active per-km reimbursement policy.'
          : 'Fuel per-km reimbursement policy is pending owner approval (new claim submissions and approvals fail closed). Seeded/test rows below are not approved payable entitlements.'
      }
    >
      {fuelClaims.length === 0 ? (
        <p className="text-sm text-slate-500">No fuel claims submitted.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3">Staff</th>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">KM × Rate</th>
                <th className="py-2 pr-3">Calculated</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {fuelClaims.map((fc) => {
                const isTestFixture = String(fc.notes || '').includes('[TEST]');
                return (
                  <tr key={fc.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium">
                      <div>{fc.staff_name}</div>
                      {fc.notes && <div className="text-xs font-normal text-slate-500">{fc.notes}</div>}
                    </td>
                    <td className="py-2 pr-3 text-xs">{formatIstDateDisplay(fc.claim_date, { compact: true })}</td>
                    <td className="py-2 pr-3 text-xs">
                      <div>{fc.distance_km} km × ₹{fc.rate_per_km}</div>
                      {isTestFixture && <div className="text-[11px] text-amber-700 font-medium">Seeded test rate (unapproved)</div>}
                    </td>
                    <td className="py-2 pr-3 font-medium">
                      <div>₹{fc.amount}</div>
                      {isTestFixture && <div className="text-[11px] text-slate-500 font-normal">Non-payable fixture</div>}
                    </td>
                    <td className="py-2 pr-3"><StatusBadge label={fc.status} tone={statusToneFor(fc.status)} /></td>
                    <td className="py-2">
                      {fc.status === 'pending' && canApproveFuel ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="primary"
                            disabled={!d10PolicyConfigured}
                            title={!d10PolicyConfigured ? 'Disabled: fuel policy pending owner approval' : 'Approve fuel claim'}
                            loading={fuelDecisionMutation.isPending}
                            onClick={() => fuelDecisionMutation.mutate({ claimId: fc.id, action: 'approve' })}
                          >
                            Approve
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!d10PolicyConfigured}
                            title={!d10PolicyConfigured ? 'Disabled: fuel policy pending owner approval' : 'Reject fuel claim'}
                            loading={fuelDecisionMutation.isPending}
                            onClick={() => fuelDecisionMutation.mutate({ claimId: fc.id, action: 'reject', reason: 'Rejected by admin' })}
                          >
                            Reject
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
