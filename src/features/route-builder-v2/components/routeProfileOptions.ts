/**
 * The routing profiles the edit bar's mode chip offers. A ride shows the
 * bike profiles; a run shows the run profiles instead (multisport phase 2).
 * `src/utils/runProfiles.js` decides which profiles are runs.
 */

export const ROUTE_PROFILE_OPTIONS = [
  { value: 'road', label: 'Road' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'mountain', label: 'Mountain' },
  { value: 'commuting', label: 'Commute' },
  { value: 'walking', label: 'Walking' },
] as const;

/** Shown instead while the route is a run (multisport phase 2). */
export const RUN_ROUTE_PROFILE_OPTIONS = [
  { value: 'run', label: 'Road & Path' },
  { value: 'trail_run', label: 'Trail' },
] as const;
