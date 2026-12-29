// S2: chat types after the v1 rewire. No more `Mutation` references —
// edits go through `replicatedEditLogic.applyAIEdit(text)`.

export type ChatRole = 'user' | 'assistant';

/**
 * Card-sized summary of one generated route option, rendered under the
 * assistant bubble when a natural-language generation produced alternatives.
 * Indexes line up with the `aiSuggestions` store array.
 */
export interface RouteOptionSummary {
  index: number;
  name: string;
  distance_km: number;
  elevation_gain_m: number;
  direction_label: string;
  familiarity_percent: number | null;
  surface_label?: string;
  /** Measured gravel+unpaved share (%) of the route; null/undefined if unknown. */
  gravel_actual_pct?: number | null;
  /** Requested gravel share (%), when the rider stated one. */
  gravel_target_pct?: number | null;
  /** True when the measured gravel share missed the ask by a wide margin. */
  gravel_shortfall?: boolean;
  /** Share (%) of the mapped route on calm/comfortable roads (LTS 1–2). */
  quiet_pct?: number | null;
  /** Share (%) of the mapped route on a protected cycleway, bike lane or shoulder. */
  bike_lane_pct?: number | null;
  /** One-line "why this route" from the planner. */
  rationale?: string;
  /** How the route measured against the rider's limits (routeLimits.ts). */
  limits?: import('../../../utils/routeLimits').LimitResult;
}

/** One stretch above the rider's Comfort level, serialized for the Route Coach prompt. */
export interface RouteComfortFlaggedStretch {
  start_km: number;
  length_km: number;
  max_class: number | 'X' | null;
  levels_above: number;
  reasons: string[];
  midpoint?: [number, number] | null;
  road_name?: string | null;
}

/** Compact comfort validation summary sent in routeSnapshot.comfort to /api/route-coach. */
export interface RouteComfortSnapshot {
  level: number;
  within_pct: number;
  unknown_pct: number;
  passes: boolean;
  flagged_count: number;
  blocked_count: number;
  flagged_stretches: RouteComfortFlaggedStretch[];
}

/**
 * A one-tap reply offered under a coach bubble. 'comfort-fit' swaps in a
 * route that fits the rider's comfort level (the non-AI comfort loop);
 * 'keep' keeps the route on the map as it is; 'sign-in' opens the guest
 * signup prompt while keeping the route on the map.
 */
export interface ChatAction {
  id: 'comfort-fit' | 'keep' | 'sign-in';
  label: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  timestamp: number;
  /**
   * 'route-options' renders selectable candidate cards under the bubble.
   * Cards are session-only — persistence/rehydration carries `text` alone.
   * 'refusal' marks a coach turn that declined / needs different phrasing
   * (drives the "Try: …" example chips). 'error' marks an infrastructure
   * failure (rate limit, 5xx, network) — rendered plainly with a Retry
   * affordance, never with phrasing hints.
   */
  kind?: 'text' | 'route-options' | 'refusal' | 'error';
  options?: RouteOptionSummary[];
  selectedOptionIndex?: number;
  /** On 'error' messages: the user text to resubmit via the Retry button. */
  retryText?: string;
  /** One-tap replies under the bubble; cleared once the rider answers. */
  actions?: ChatAction[];
}

/**
 * Stage of an in-flight chat turn, for progress copy in the chat bubble
 * and the matching map overlays. `null` = idle. Emission: submitChatMessage
 * owns 'thinking'/'generating' and the terminal null; applyAIEditViaCoach
 * emits 'rerouting'/'measuring' during client-side geometry work.
 */
export type ChatPhase = 'thinking' | 'generating' | 'rerouting' | 'measuring';

/**
 * Client-side mirror of api/route-coach.js RECENT_WINDOW — only this many
 * trailing turns are sent (the server slices defensively too).
 */
export const CHAT_HISTORY_WINDOW = 10;

export interface ChatSession {
  messages: ChatMessage[];
  isProcessing: boolean;
  showExamplesHint: boolean;
  showAfterRefuseHint: boolean;
}
