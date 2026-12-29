import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import UserPreferencesContext from '../../contexts/UserPreferencesContext.jsx';
import { useUnits } from '../units.jsx';

describe('useUnits — UserPreferencesContext bridge', () => {
  it('honors metric unitsPreference from UserPreferencesContext without UnitPreferencesProvider', () => {
    const updateUnitsPreference = vi.fn();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <UserPreferencesContext.Provider
        value={{
          timezone: 'UTC',
          unitsPreference: 'metric',
          loading: false,
          refreshPreferences: () => {},
          updateUnitsPreference,
        }}
      >
        {children}
      </UserPreferencesContext.Provider>
    );

    const { result } = renderHook(() => useUnits(), { wrapper });

    expect(result.current.useImperial).toBe(false);
    expect(result.current.distanceUnit).toBe('km');
    expect(result.current.elevationUnit).toBe('m');
    expect(result.current.formatDistance(10)).toBe('10.0 km');
    expect(result.current.formatElevation(500)).toBe('500 m');

    act(() => {
      result.current.setUseImperial(true);
    });
    expect(updateUnitsPreference).toHaveBeenCalledWith('imperial');
  });

  it('defaults to imperial when unitsPreference is imperial', () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <UserPreferencesContext.Provider
        value={{
          timezone: 'America/Denver',
          unitsPreference: 'imperial',
          loading: false,
          refreshPreferences: () => {},
          updateUnitsPreference: vi.fn(),
        }}
      >
        {children}
      </UserPreferencesContext.Provider>
    );

    const { result } = renderHook(() => useUnits(), { wrapper });

    expect(result.current.useImperial).toBe(true);
    expect(result.current.distanceUnit).toBe('mi');
    expect(result.current.elevationUnit).toBe('ft');
  });
});
