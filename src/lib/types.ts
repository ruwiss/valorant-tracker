export interface ConnectionStatus {
  connected: boolean;
  region: string;
  message: string;
}

/**
 * Payload emitted by the backend `connection_changed` event (and returned by
 * the `get_connection_status` command). The backend supervisor owns the
 * connection lifecycle and pushes these to the frontend.
 */
export interface ConnectionEvent {
  status:
    | "connected"
    | "riot_connected"
    | "connecting"
    | "waiting_for_game"
    | "paused";
  region: string;
  /** Signed-in puuid when Riot tokens are live (chat without a match roster). */
  puuid?: string;
}

export interface PlayerData {
  puuid: string;
  name: string;
  agent: string;
  locked: boolean;
  party: string;
  is_me: boolean;
  rank_tier: number;
  rank_rr: number;
  level: number;
  previous_encounter?: number; // 1 = Last game, 2 = Two games ago
  previous_encounter_agent?: string;
  previous_encounter_was_enemy?: boolean;
  /** Equipped player card UUID — used for soft banner art in the roster. */
  player_card_id?: string | null;
  /** Riot hid this identity; `name` was recalled from a previous match. */
  name_from_history?: boolean;
  /** Finished matches shared with this player. Live roster excludes the current match. */
  times_seen?: number;
  /** Selected agent's current Act mastery level (ShortLevel), when known. */
  agent_level?: number | null;
  /** Selected agent's persistent Lifetime mastery level (LongLevel), when known. */
  agent_long_level?: number | null;
}

export interface AgentMasteryEntry {
  agent: string;
  /** Current Act level (`ShortLevel`). */
  short_level: number;
  /** Previous Act level (`PreviousShortLevel`). */
  previous_short_level: number;
  /** Persistent Lifetime level (`LongLevel`). */
  long_level: number;
}

export interface FrequentAgentPick {
  agent: string;
  games: number;
}

export interface FrequentTeammate {
  party_group?: number | null;
  puuid: string;
  name: string;
  games_together: number;
  last_played_at_ms?: number | null;
  top_agents?: FrequentAgentPick[];
}

export interface FrequentTeammatesResponse {
  status: "ok" | "rate_limited" | "error" | string;
  retry_after_secs?: number;
  matches_scanned?: number;
  from_cache?: boolean;
  cache_for_ms?: number;
  teammates?: FrequentTeammate[];
  top_agents?: FrequentAgentPick[];
}

export interface GameState {
  game_pod_id?: string | null;
  state: "idle" | "pregame" | "ingame" | "disconnected";
  match_id: string | null;
  map_name: string | null;
  mode_name: string | null;
  /** Raw Riot queue id when the backend knows it (`swiftplay`, `competitive`, ...). */
  queue_id?: string | null;
  side: string | null;
  allies: PlayerData[];
  enemies: PlayerData[];
  ally_score: number | null;
  enemy_score: number | null;
}

export interface LastMatchPlayer {
  puuid: string;
  name: string;
  agent: string;
  team_id: string;
  party: string;
  is_me: boolean;
  rank_tier: number;
  level: number;
  player_card_id?: string | null;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  acs: number;
  /** Riot hid this identity; `name` was recalled from a previous match. */
  name_from_history?: boolean;
  /** Finished matches shared with this player, including this recap once it has been counted. */
  times_seen?: number;
  /** Played agent's persistent Lifetime mastery level (LongLevel) from match-details. */
  agent_long_level?: number | null;
}

export interface LastMatch {
  match_id: string;
  map_name: string;
  queue_id: string;
  game_start_millis: number;
  game_length_millis: number | null;
  ally_score: number;
  enemy_score: number;
  won: boolean | null;
  completion_state: string;
  is_ranked: boolean;
  is_ffa: boolean;
  rounds_played: number;
  placement: number | null;
  me: LastMatchPlayer;
  allies: LastMatchPlayer[];
  enemies: LastMatchPlayer[];
}

export interface ChatMessage {
  body: string;
  cid: string;
  game_name: string;
  game_tag: string;
  id: string;
  mid: string;
  puuid: string;
  read: boolean;
  time: string;
  type: string;
}

export interface Conversation {
  cid: string;
  direct_messages: boolean;
  global_read: boolean;
  message_history: boolean;
  muted: boolean;
  muted_restriction: boolean;
  type: string;
  unread_count: number;
  game_name?: string; // Enhanced with player name
}

export interface PaginatedMessages {
  messages: ChatMessage[];
  total: number;
  page: number;
  page_size: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface Friend {
  activePlatform: string | null;
  displayGroup: string;
  game_name: string;
  game_tag: string;
  group: string;
  last_online_ts: number | null;
  name: string;
  note: string;
  pid: string;
  puuid: string;
  region: string;
}

/** Riot local `/chat/v4/friendrequests` item (we only surface outgoing). */
export interface FriendRequest {
  game_name: string;
  game_tag: string;
  name: string;
  note: string;
  pid: string;
  puuid: string;
  region: string;
  /** `"pending_out"` we sent · `"pending_in"` they sent */
  subscription: string;
}

// ===== Player Settings (Ares.PlayerSettings) =====
// Read from local Riot Client preferences via the `get_player_settings` command.

export interface ActionMapping {
  alt: boolean;
  bindIndex: number;
  characterName: string;
  cmd: boolean;
  ctrl: boolean;
  key: string;
  name: string;
  shift: boolean;
}

export interface BoolSetting {
  settingEnum: string;
  value: boolean;
}

export interface FloatSetting {
  settingEnum: string;
  value: number;
}

export interface IntSetting {
  settingEnum: string;
  value: number;
}

export interface StringSetting {
  settingEnum: string;
  value: string;
}

export interface PlayerSettingsData {
  actionMappings: ActionMapping[];
  boolSettings: BoolSetting[];
  floatSettings: FloatSetting[];
  intSettings: IntSetting[];
  stringSettings: StringSetting[];
  roamingSetttingsVersion: number;
  // Optional round-trip fields (present in cloud payload).
  axisMappings?: unknown[];
  settingsProfiles?: unknown[];
  settingsProfileData?: unknown;
}

export interface PlayerSettingsResponse {
  data: PlayerSettingsData;
  modified: number;
  settings_type: string;
}

// Lightweight preset metadata returned by the backend (no heavy settings blob).
export interface PresetMeta {
  id: string;
  name: string;
  created_at: number; // unix seconds
  source_puuid: string;
  auto_backup: boolean;
  /** Hipfire mouse sensitivity (MouseSensitivity). */
  sensitivity: number | null;
  /** ADS sensitivity multiplier (MouseSensitivityADS). */
  sensitivity_ads: number | null;
  /** Scoped / zoomed sensitivity multiplier (MouseSensitivityZoomed). */
  sensitivity_zoomed: number | null;
}

// ===== Crosshair (SavedCrosshairProfileData) =====
export interface CrosshairColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface CrosshairLines {
  lineThickness: number;
  lineLength: number;
  lineLengthVertical: number;
  lineOffset: number;
  opacity: number;
  bShowLines: boolean;
  bAllowVertScaling: boolean;
}

// One weapon layer (primary / aDS / focusMode).
export interface CrosshairLayer {
  color: CrosshairColor;
  colorCustom: CrosshairColor;
  bUseCustomColor: boolean;
  bHasOutline: boolean;
  outlineThickness: number;
  outlineColor: CrosshairColor;
  outlineOpacity: number;
  centerDotSize: number;
  centerDotOpacity: number;
  bDisplayCenterDot: boolean;
  innerLines: CrosshairLines;
  outerLines: CrosshairLines;
}

export interface CrosshairProfile {
  profileName: string;
  primary: CrosshairLayer;
  aDS?: CrosshairLayer;
  bUseAdvancedOptions?: boolean;
}

export interface CrosshairProfileData {
  currentProfile: number;
  profiles: CrosshairProfile[];
}
