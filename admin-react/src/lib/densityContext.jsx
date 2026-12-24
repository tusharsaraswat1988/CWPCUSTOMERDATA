import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export const DENSITY_STORAGE_KEY = 'cwp_admin_density';
export const DEFAULT_DENSITY = 'compact';

export const DENSITY_PRESETS = [
  { id: 'compact', label: 'Compact', shortLabel: 'Cmp', description: 'High density (~80% zoom feel at 100%)' },
  { id: 'standard', label: 'Standard', shortLabel: 'Std', description: 'Balanced default spacing' },
  { id: 'comfortable', label: 'Comfortable', shortLabel: 'Cmf', description: 'Relaxed spacing for large screens' },
];

const VALID_DENSITIES = new Set(DENSITY_PRESETS.map((p) => p.id));

function readInitialDensity() {
  if (typeof window === 'undefined') return DEFAULT_DENSITY;
  try {
    const stored = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    if (stored && VALID_DENSITIES.has(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DENSITY;
}

function applyDensityAttribute(density) {
  if (typeof document === 'undefined') return;
  const safe = VALID_DENSITIES.has(density) ? density : DEFAULT_DENSITY;
  document.documentElement.dataset.density = safe;
}

const DensityContext = createContext({
  density: DEFAULT_DENSITY,
  setDensity: () => {},
  presets: DENSITY_PRESETS,
});

export function DensityProvider({ children }) {
  const [density, setDensityState] = useState(readInitialDensity);

  useEffect(() => {
    applyDensityAttribute(density);
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, density);
    } catch {
      // ignore storage errors
    }
  }, [density]);

  const setDensity = useCallback((next) => {
    const safe = VALID_DENSITIES.has(next) ? next : DEFAULT_DENSITY;
    setDensityState(safe);
    applyDensityAttribute(safe);
  }, []);

  const value = useMemo(
    () => ({ density, setDensity, presets: DENSITY_PRESETS }),
    [density, setDensity]
  );

  return <DensityContext.Provider value={value}>{children}</DensityContext.Provider>;
}

export function useDensity() {
  return useContext(DensityContext);
}
