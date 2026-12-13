use serde::{Deserialize, Deserializer, Serialize};

/// Missing/null/unexpected JSON becomes `None` instead of failing the parent payload.
fn lenient_opt<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    if value.is_null() {
        return Ok(None);
    }
    Ok(serde_json::from_value(value).ok())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntitlementsResponse {
    #[serde(rename = "accessToken")]
    pub access_token: String,
    pub token: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionData {
    #[serde(rename = "launchConfiguration")]
    pub launch_configuration: Option<LaunchConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LaunchConfig {
    pub arguments: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionResponse {
    pub data: Option<VersionData>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VersionData {
    #[serde(rename = "riotClientVersion")]
    pub riot_client_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregamePlayer {
    #[serde(rename = "MatchID")]
    pub match_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregameMatch {
    #[serde(default, rename = "GamePodID")]
    pub game_pod_id: Option<String>,
    #[serde(rename = "MapID")]
    pub map_id: String,
    #[serde(rename = "QueueID")]
    pub queue_id: String,
    pub ally_team: Option<PregameTeam>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregameTeam {
    #[serde(rename = "TeamID")]
    pub team_id: String,
    pub players: Vec<PregamePlayerInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregamePlayerInfo {
    pub subject: String,
    #[serde(rename = "CharacterID")]
    pub character_id: String,
    pub character_selection_state: String,
    pub competitive_tier: i32,
    pub player_identity: Option<PlayerIdentity>,
    #[serde(
        default,
        rename = "bonsaiBloomline",
        alias = "BonsaiBloomline",
        deserialize_with = "lenient_opt"
    )]
    pub bonsai_bloomline: Option<BonsaiBloomlineInfo>,
}

/// Embedded agent mastery snippet on pregame/coregame/match-details players.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BonsaiBloomlineInfo {
    #[serde(default, alias = "BloomlineShortLevel")]
    pub bloomline_short_level: Option<u32>,
    #[serde(default, alias = "BloomlineLongLevel")]
    pub bloomline_long_level: Option<u32>,
}

/// Full player agent mastery response from `GET /bloomline/v0/players/{puuid}`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BloomlinePlayerResponse {
    #[serde(default)]
    pub subject: String,
    #[serde(default)]
    pub bonsais: Vec<BonsaiEntry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BonsaiEntry {
    #[serde(default, rename = "BonsaiID")]
    pub bonsai_id: String,
    #[serde(default)]
    pub flourish: Option<BonsaiFlourish>,
    #[serde(default)]
    pub track_progress_list: Vec<BonsaiTrackProgress>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BonsaiFlourish {
    #[serde(default)]
    pub short_level: u32,
    #[serde(default)]
    pub previous_short_level: u32,
    #[serde(default)]
    pub long_level: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BonsaiTrackProgress {
    #[serde(default)]
    pub track_level: u32,
}

/// Frontend-facing agent mastery level entry (one per agent with level > 0).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentMasteryEntry {
    pub agent: String,
    /// Current Act level (`ShortLevel`).
    pub short_level: u32,
    /// Previous Act level (`PreviousShortLevel`).
    pub previous_short_level: u32,
    /// Persistent Lifetime level (`LongLevel`).
    pub long_level: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PlayerIdentity {
    #[serde(default)]
    pub account_level: i32,
    /// Equipped player card UUID (used for banner art via valorant-api media).
    /// Riot sends `PlayerCardID` (all-caps ID); accept a few aliases just in case.
    #[serde(
        default,
        rename = "PlayerCardID",
        alias = "PlayerCardId",
        alias = "playerCardId"
    )]
    pub player_card_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct CoregamePlayer {
    #[serde(rename = "MatchID")]
    pub match_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct CoregameMatch {
    #[serde(default, rename = "GamePodID")]
    pub game_pod_id: Option<String>,
    #[serde(rename = "MapID")]
    pub map_id: String,
    /// Not in the public schema, but present on some shards. Empty when absent.
    #[serde(default, rename = "QueueID")]
    pub queue_id: String,
    /// `/Game/GameModes/...` — distinguishes deathmatch/swiftplay, not competitive vs unrated.
    #[serde(default, rename = "ModeID", deserialize_with = "lenient_opt")]
    pub mode_id: Option<String>,
    #[serde(default, rename = "ProvisioningFlow", deserialize_with = "lenient_opt")]
    pub provisioning_flow: Option<String>,
    #[serde(default, rename = "MatchmakingData", deserialize_with = "lenient_opt")]
    pub matchmaking_data: Option<CoregameMatchmaking>,
    pub players: Vec<CoregamePlayerInfo>,
    /// `"IN_PROGRESS"` while the round is live. Riot flips this (and/or fills
    /// `PostGameDetails`) when the match is over, often while the player
    /// endpoint still returns the residual match id.
    #[serde(default, deserialize_with = "lenient_opt")]
    pub state: Option<String>,
    /// Non-null once the match has a result. Presence can still say INGAME
    /// on the post-game scoreboard.
    #[serde(default, deserialize_with = "lenient_opt")]
    pub post_game_details: Option<serde_json::Value>,
    #[serde(default, rename = "AllMUCName")]
    pub all_muc_name: Option<String>,
    #[serde(default, rename = "TeamMUCName")]
    pub team_muc_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
pub struct CoregameMatchmaking {
    #[serde(default, rename = "QueueID")]
    pub queue_id: String,
}

impl CoregameMatch {
    /// True when Riot has marked this core-game session as finished.
    pub fn has_ended(&self) -> bool {
        if self
            .post_game_details
            .as_ref()
            .is_some_and(|v| !v.is_null())
        {
            return true;
        }
        self.state
            .as_deref()
            .is_some_and(|s| !s.is_empty() && !s.eq_ignore_ascii_case("IN_PROGRESS"))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct CoregamePlayerInfo {
    pub subject: String,
    #[serde(rename = "CharacterID")]
    pub character_id: String,
    #[serde(rename = "TeamID")]
    pub team_id: String,
    pub player_identity: Option<PlayerIdentity>,
    pub seasonal_badge_info: Option<SeasonalBadgeInfo>,
    #[serde(
        default,
        rename = "bonsaiBloomline",
        alias = "BonsaiBloomline",
        deserialize_with = "lenient_opt"
    )]
    pub bonsai_bloomline: Option<BonsaiBloomlineInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SeasonalBadgeInfo {
    pub rank: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PlayerNameInfo {
    pub subject: String,
    pub game_name: String,
    pub tag_line: String,
}

// Frontend types
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionStatus {
    pub connected: bool,
    pub region: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GameState {
    /// Raw Riot data-center identifier, retained for admin diagnostics.
    #[serde(default)]
    pub game_pod_id: Option<String>,
    pub state: String, // "idle" | "pregame" | "ingame"
    pub match_id: Option<String>,
    pub map_name: Option<String>,
    pub mode_name: Option<String>,
    pub side: Option<String>,
    pub allies: Vec<PlayerData>,
    pub enemies: Vec<PlayerData>,
    // Round score while ingame (from our own Riot presence). None in pregame/idle.
    pub ally_score: Option<i32>,
    pub enemy_score: Option<i32>,
    /// Raw Riot queue id (`swiftplay`, `competitive`, ...), when known.
    #[serde(default)]
    pub queue_id: Option<String>,
    /// Turkish mode label for the admin panel. The overlay keeps `mode_name`.
    #[serde(default)]
    pub report_mode: Option<String>,
    /// Outside a match: "queue" while matchmaking, "custom" in a custom lobby.
    #[serde(default)]
    pub activity: Option<String>,
    /// Raw party state from our own presence (`MATCHMAKING`, `DEFAULT`, ...).
    #[serde(default)]
    pub party_state: Option<String>,
    #[serde(default)]
    pub party_size: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerData {
    pub puuid: String,
    pub name: String,
    pub agent: String,
    pub locked: bool,
    pub party: String,
    pub is_me: bool,
    pub rank_tier: i32,
    pub rank_rr: i32,
    pub level: i32,
    pub previous_encounter: Option<u32>, // 1 = Last game, 2 = Two games ago
    pub previous_encounter_agent: Option<String>,
    pub previous_encounter_was_enemy: Option<bool>,
    /// Equipped player card UUID for soft banner background in the roster.
    #[serde(default)]
    pub player_card_id: Option<String>,
    /// Riot hid this identity; `name` was filled from a previous match we stored.
    #[serde(default)]
    pub name_from_history: bool,
    /// Finished matches this install has shared with this player. The live roster
    /// does not include the match currently being played.
    #[serde(default)]
    pub times_seen: u32,
    /// Selected agent's current Act mastery level (`ShortLevel`), when known.
    #[serde(default)]
    pub agent_level: Option<u32>,
    /// Selected agent's persistent Lifetime mastery level (`LongLevel`), when known.
    #[serde(default)]
    pub agent_long_level: Option<u32>,
}

// Presence types for party detection
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresencesResponse {
    pub presences: Vec<Presence>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Presence {
    pub puuid: String,
    /// "valorant" or "league_of_legends". Missing on older local responses.
    #[serde(default)]
    pub product: Option<String>,
    pub private: Option<String>,
}

/// One layer of private presence. Current clients nest the same keys under
/// `matchPresenceData` / `partyPresenceData`; older clients leave them flat.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PresenceSlice {
    #[serde(default, deserialize_with = "lenient_opt")]
    party_id: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    session_loop_state: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_owner_session_loop_state: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_owner_match_score_ally_team: Option<i32>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_owner_match_score_enemy_team: Option<i32>,
    #[serde(default, deserialize_with = "lenient_opt")]
    queue_id: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_state: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_size: Option<i32>,
    #[serde(default, deserialize_with = "lenient_opt")]
    provisioning_flow: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_owner_provisioning_flow: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    match_map: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    party_owner_match_map: Option<String>,
    #[serde(default, deserialize_with = "lenient_opt")]
    queue_entry_time: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPresencePrivate {
    #[serde(flatten)]
    flat: PresenceSlice,
    #[serde(default)]
    match_presence_data: Option<PresenceSlice>,
    #[serde(default)]
    party_presence_data: Option<PresenceSlice>,
}

fn first_text(parts: impl IntoIterator<Item = Option<String>>) -> Option<String> {
    parts.into_iter().flatten().find(|s| !s.trim().is_empty())
}

fn first_int(parts: [Option<i32>; 3]) -> Option<i32> {
    parts.into_iter().flatten().next()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", from = "RawPresencePrivate")]
pub struct PresencePrivate {
    pub party_id: Option<String>,
    // Live match info exposed by the Riot client in our own presence. Used to
    // surface the round score (the GLZ match endpoints do not include it).
    pub session_loop_state: Option<String>, // "MENUS" | "PREGAME" | "INGAME"
    pub party_owner_match_score_ally_team: Option<i32>,
    pub party_owner_match_score_enemy_team: Option<i32>,
    pub queue_id: Option<String>,
    pub party_state: Option<String>,
    pub party_size: Option<i32>,
    pub provisioning_flow: Option<String>,
    pub party_owner_provisioning_flow: Option<String>,
    pub match_map: Option<String>,
    pub party_owner_match_map: Option<String>,
    /// Riot sentinel `0001...` means not in queue. A real timestamp means searching.
    pub queue_entry_time: Option<String>,
}

impl From<RawPresencePrivate> for PresencePrivate {
    fn from(raw: RawPresencePrivate) -> Self {
        let flat = raw.flat;
        let match_data = raw.match_presence_data.unwrap_or_default();
        let party = raw.party_presence_data.unwrap_or_default();
        Self {
            party_id: first_text([flat.party_id, party.party_id, match_data.party_id]),
            session_loop_state: first_text([
                flat.session_loop_state,
                match_data.session_loop_state,
                party.session_loop_state,
                flat.party_owner_session_loop_state,
                match_data.party_owner_session_loop_state,
                party.party_owner_session_loop_state,
            ]),
            party_owner_match_score_ally_team: first_int([
                flat.party_owner_match_score_ally_team,
                match_data.party_owner_match_score_ally_team,
                party.party_owner_match_score_ally_team,
            ]),
            party_owner_match_score_enemy_team: first_int([
                flat.party_owner_match_score_enemy_team,
                match_data.party_owner_match_score_enemy_team,
                party.party_owner_match_score_enemy_team,
            ]),
            queue_id: first_text([flat.queue_id, match_data.queue_id, party.queue_id]),
            party_state: first_text([flat.party_state, party.party_state, match_data.party_state]),
            party_size: first_int([flat.party_size, party.party_size, match_data.party_size]),
            provisioning_flow: first_text([
                flat.provisioning_flow,
                match_data.provisioning_flow,
                party.provisioning_flow,
            ]),
            party_owner_provisioning_flow: first_text([
                flat.party_owner_provisioning_flow,
                match_data.party_owner_provisioning_flow,
                party.party_owner_provisioning_flow,
            ]),
            match_map: first_text([flat.match_map, match_data.match_map, party.match_map]),
            party_owner_match_map: first_text([
                flat.party_owner_match_map,
                match_data.party_owner_match_map,
                party.party_owner_match_map,
            ]),
            queue_entry_time: first_text([
                flat.queue_entry_time,
                party.queue_entry_time,
                match_data.queue_entry_time,
            ]),
        }
    }
}

/// Parsed view of *our* Riot presence (session phase + live score).
#[derive(Debug, Clone, Default)]
pub struct MyPresence {
    /// "MENUS" | "PREGAME" | "INGAME" (as reported by the client).
    pub session_loop_state: Option<String>,
    pub ally_score: Option<i32>,
    pub enemy_score: Option<i32>,
    pub queue_id: Option<String>,
    pub party_state: Option<String>,
    pub party_size: Option<i32>,
    pub provisioning_flow: Option<String>,
    pub queue_entry_time: Option<String>,
}

impl MyPresence {
    pub fn is_menus(&self) -> bool {
        self.session_loop_state
            .as_deref()
            .is_some_and(|s| s.eq_ignore_ascii_case("MENUS"))
    }
}

// Party types
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PartyPlayerResponse {
    #[serde(rename = "CurrentPartyID")]
    pub current_party_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PartyResponse {
    pub members: Vec<PartyMember>,
}


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PartyMember {
    pub subject: Option<String>,
}

// MMR types
// Note: CompetitiveTier/RankedRating live under SeasonalInfoBySeasonID entries,
// not on the queue-skill object itself. Current rank is best read from
// LatestCompetitiveUpdate.TierAfterUpdate when present.
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct MmrResponse {
    pub queue_skills: Option<QueueSkills>,
    #[serde(default)]
    pub latest_competitive_update: Option<LatestCompetitiveUpdate>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct LatestCompetitiveUpdate {
    #[serde(default)]
    pub tier_after_update: Option<u32>,
    #[serde(default)]
    pub ranked_rating_after_update: Option<u32>,
    #[serde(default)]
    pub tier_before_update: Option<u32>,
    #[serde(default)]
    pub ranked_rating_before_update: Option<u32>,
    #[serde(default, rename = "SeasonID")]
    pub season_id: Option<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueSkills {
    pub competitive: Option<CompetitiveSkill>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct CompetitiveSkill {
    // These top-level fields are not in current API docs but kept optional
    // for forward/backward compatibility with older payloads.
    #[serde(default)]
    pub competitive_tier: Option<u32>,
    #[serde(default)]
    pub ranked_rating: Option<u32>,
    #[serde(rename = "SeasonalInfoBySeasonID", default)]
    pub seasonal_info_by_season_id: Option<std::collections::HashMap<String, SeasonalInfo>>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SeasonalInfo {
    #[serde(rename = "SeasonID", default)]
    pub season_id: Option<String>,
    #[serde(default)]
    pub competitive_tier: Option<u32>,
    /// Some payloads expose current act rank as `Rank` instead of / in addition to CompetitiveTier.
    #[serde(default)]
    pub rank: Option<u32>,
    #[serde(default)]
    pub ranked_rating: Option<u32>,
    #[serde(default)]
    pub number_of_wins: Option<u32>,
    #[serde(default)]
    pub number_of_wins_with_placements: Option<u32>,
    #[serde(default)]
    pub number_of_games: Option<u32>,
    #[serde(default)]
    pub leaderboard_rank: Option<u32>,
    #[serde(rename = "WinsByTier", default)]
    pub wins_by_tier: Option<std::collections::HashMap<String, u32>>,
}

impl SeasonalInfo {
    /// Prefer CompetitiveTier; fall back to Rank when tier is missing/zero.
    pub fn effective_tier(&self) -> u32 {
        let ct = self.competitive_tier.unwrap_or(0);
        if ct > 0 {
            return ct;
        }
        self.rank.unwrap_or(0)
    }
}

// Match History types
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct MatchHistoryResponse {
    pub subject: Option<String>,
    pub history: Option<Vec<MatchHistoryEntry>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct MatchHistoryEntry {
    #[serde(rename = "MatchID")]
    pub match_id: String,
    pub game_start_time: Option<u64>,
    #[serde(rename = "QueueID")]
    pub queue_id: Option<String>,
}

// Match Details types
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchDetailsResponse {
    pub match_info: Option<MatchInfo>,
    pub players: Option<Vec<MatchPlayer>>,
    #[serde(default)]
    pub teams: Option<Vec<MatchTeam>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchInfo {
    pub match_id: Option<String>,
    #[serde(rename = "queueID")]
    pub queue_id: Option<String>,
    #[serde(default)]
    pub map_id: Option<String>,
    #[serde(default)]
    pub game_start_millis: Option<u64>,
    #[serde(default)]
    pub game_length_millis: Option<u64>,
    #[serde(default)]
    pub is_completed: Option<bool>,
    #[serde(default)]
    pub is_ranked: Option<bool>,
    #[serde(default)]
    pub completion_state: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchPlayer {
    pub subject: String,
    #[serde(default)]
    pub party_id: String,
    pub team_id: Option<String>,
    #[serde(default, alias = "GameName")]
    pub game_name: Option<String>,
    #[serde(default, alias = "TagLine")]
    pub tag_line: Option<String>,
    #[serde(default)]
    pub character_id: Option<String>,
    #[serde(default)]
    pub stats: Option<MatchPlayerStats>,
    #[serde(default, alias = "RoundDamage")]
    pub round_damage: Option<Vec<RoundDamage>>,
    #[serde(default)]
    pub competitive_tier: Option<i32>,
    #[serde(default)]
    pub account_level: Option<i32>,
    #[serde(default)]
    pub player_card: Option<String>,
    #[serde(default)]
    pub is_observer: Option<bool>,
    #[serde(
        default,
        rename = "bonsaiBloomline",
        alias = "BonsaiBloomline",
        deserialize_with = "lenient_opt"
    )]
    pub bonsai_bloomline: Option<BonsaiBloomlineInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RoundDamage {
    #[serde(default, alias = "Damage")]
    pub damage: Option<i32>,
    #[serde(default, alias = "Headshots")]
    pub headshots: Option<i32>,
    #[serde(default, alias = "Bodyshots")]
    pub bodyshots: Option<i32>,
    #[serde(default, alias = "Legshots")]
    pub legshots: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MatchPlayerStats {
    #[serde(default)]
    pub score: Option<i32>,
    #[serde(default)]
    pub rounds_played: Option<i32>,
    #[serde(default)]
    pub kills: Option<i32>,
    #[serde(default)]
    pub deaths: Option<i32>,
    #[serde(default)]
    pub assists: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchTeam {
    #[serde(default)]
    pub team_id: Option<String>,
    #[serde(default)]
    pub won: Option<bool>,
    #[serde(default)]
    pub rounds_played: Option<i32>,
    #[serde(default)]
    pub rounds_won: Option<i32>,
    #[serde(default)]
    pub num_points: Option<i32>,
}

/// Finished-match recap shown on the idle screen.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastMatch {
    pub match_id: String,
    pub map_name: String,
    pub queue_id: String,
    pub game_start_millis: u64,
    pub game_length_millis: Option<u64>,
    pub ally_score: i32,
    pub enemy_score: i32,
    /// `true` win, `false` loss, `None` draw / unknown.
    pub won: Option<bool>,
    pub completion_state: String,
    pub is_ranked: bool,
    pub is_ffa: bool,
    pub rounds_played: i32,
    pub placement: Option<i32>,
    pub me: LastMatchPlayer,
    pub allies: Vec<LastMatchPlayer>,
    pub enemies: Vec<LastMatchPlayer>,
}

/// Agent pick count from the scanned window (at most 3).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrequentAgentPick {
    pub agent: String,
    pub games: u32,
}

/// One player who shared this subject's party in recent matches.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrequentTeammate {
    #[serde(default)]
    pub party_group: Option<u32>,
    pub puuid: String,
    pub name: String,
    pub games_together: u32,
    #[serde(default)]
    pub last_played_at_ms: Option<u64>,
    #[serde(default)]
    pub top_agents: Vec<FrequentAgentPick>,
}

/// On-demand frequent-stack scan from the player panel.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FrequentTeammatesResponse {
    /// `"ok"` | `"rate_limited"` | `"error"`
    pub status: String,
    #[serde(default)]
    pub retry_after_secs: u32,
    #[serde(default)]
    pub matches_scanned: u32,
    #[serde(default)]
    pub from_cache: bool,
    #[serde(default)]
    pub cache_for_ms: u64,
    #[serde(default)]
    pub teammates: Vec<FrequentTeammate>,
    /// Selected player's most-played agents in the scanned window (max 3).
    #[serde(default)]
    pub top_agents: Vec<FrequentAgentPick>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastMatchPlayer {
    pub puuid: String,
    pub name: String,
    pub agent: String,
    pub team_id: String,
    pub party: String,
    pub is_me: bool,
    pub rank_tier: i32,
    pub level: i32,
    pub player_card_id: Option<String>,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    pub score: i32,
    pub acs: i32,
    /// Riot hid this identity; `name` was filled from a previous match we stored.
    #[serde(default)]
    pub name_from_history: bool,
    /// Finished matches shared with this player, including the one this card recaps.
    #[serde(default)]
    pub times_seen: u32,
    /// Played agent's persistent Lifetime mastery level (`LongLevel`) from match-details.
    #[serde(default)]
    pub agent_long_level: Option<u32>,
}

// Loadout types
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct LoadoutsResponse {
    pub loadouts: Vec<PlayerLoadout>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PlayerLoadout {
    #[serde(rename = "CharacterID")]
    pub character_id: String,
    pub loadout: LoadoutData,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct LoadoutData {
    pub subject: String,
    pub items: std::collections::HashMap<String, LoadoutItem>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub sprays: Option<LoadoutSprays>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub expressions: Option<LoadoutExpressions>,
}

// Pregame loadout types (different structure)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregameLoadoutsResponse {
    pub loadouts: Vec<PregameLoadoutData>,
    pub loadouts_valid: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct PregameLoadoutData {
    pub subject: String,
    pub items: std::collections::HashMap<String, LoadoutItem>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub sprays: Option<LoadoutSprays>,
    #[serde(default, deserialize_with = "lenient_opt")]
    pub expressions: Option<LoadoutExpressions>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
pub struct LoadoutSprays {
    #[serde(default)]
    pub spray_selections: Option<Vec<SpraySelection>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SpraySelection {
    #[serde(rename = "SocketID", default)]
    pub socket_id: String,
    #[serde(rename = "SprayID", default)]
    pub spray_id: String,
    #[serde(rename = "LevelID", default)]
    pub level_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "PascalCase")]
pub struct LoadoutExpressions {
    #[serde(rename = "AESSelections", default)]
    pub aes_selections: Option<Vec<AesSelection>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct AesSelection {
    #[serde(rename = "SocketID", default)]
    pub socket_id: String,
    #[serde(rename = "AssetID", default)]
    pub asset_id: String,
    #[serde(rename = "TypeID", default)]
    pub type_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct LoadoutItem {
    #[serde(rename = "ID")]
    pub id: String,
    #[serde(rename = "TypeID")]
    pub type_id: String,
    pub sockets: Option<std::collections::HashMap<String, SocketItem>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SocketItem {
    #[serde(rename = "ID")]
    pub id: String,
    pub item: SocketItemData,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SocketItemData {
    #[serde(rename = "ID")]
    pub id: String,
    #[serde(rename = "TypeID")]
    pub type_id: String,
}

// Frontend loadout response
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerSkinData {
    pub puuid: String,
    pub skins: Vec<WeaponSkin>,
    #[serde(default)]
    pub expressions: Vec<EquippedExpression>,
}

/// Equipped spray-wheel slot (spray or flex/donatı).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EquippedExpression {
    pub socket_id: String,
    pub asset_id: String,
    /// "spray" | "flex"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WeaponSkin {
    pub weapon_id: String,
    pub skin_id: Option<String>,
    /// Equipped upgrade level, which can be lower than the highest owned level.
    pub skin_level_id: Option<String>,
    pub chroma_id: Option<String>,
    pub buddy_id: Option<String>,
}

// Chat Related Structs
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatHistoryResponse {
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
}

fn deserialize_chat_time<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    match value {
        serde_json::Value::String(s) => Ok(s),
        serde_json::Value::Number(n) => Ok(n.to_string()),
        _ => Ok(String::new()),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub cid: String,
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub game_tag: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub mid: String,
    #[serde(default)]
    pub puuid: String,
    #[serde(default)]
    pub read: bool,
    #[serde(default, deserialize_with = "deserialize_chat_time", alias = "timestamp")]
    pub time: String,
    #[serde(rename = "type", default)]
    pub message_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationsResponse {
    #[serde(default)]
    pub conversations: Vec<Conversation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversation {
    #[serde(default)]
    pub cid: String,
    #[serde(default)]
    pub direct_messages: bool,
    #[serde(default)]
    pub global_read: bool,
    #[serde(default)]
    pub message_history: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub muted_restriction: bool,
    #[serde(rename = "type", default)]
    pub conversation_type: String,
    #[serde(default)]
    pub unread_count: i32,
    pub game_name: Option<String>, // Enhanced with player name if DM
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendChatRequest {
    pub cid: String,
    pub message: String,
    #[serde(rename = "type")]
    pub message_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendChatResponse {
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaginatedMessages {
    pub messages: Vec<ChatMessage>,
    pub total: usize,
    pub page: usize,
    pub page_size: usize,
    pub has_next: bool,
    pub has_prev: bool,
}


// Friend & Chat Participants Structs
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendsResponse {
    pub friends: Vec<Friend>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Friend {
    #[serde(rename = "activePlatform")]
    pub active_platform: Option<String>,
    #[serde(rename = "displayGroup")]
    pub display_group: String,
    pub game_name: String,
    pub game_tag: String,
    pub group: String,
    pub last_online_ts: Option<i64>,
    pub name: String,
    pub note: String,
    pub pid: String,
    pub puuid: String,
    pub region: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequestsResponse {
    #[serde(default)]
    pub requests: Vec<FriendRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FriendRequest {
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub game_tag: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub pid: String,
    #[serde(default)]
    pub puuid: String,
    #[serde(default)]
    pub region: String,
    /// `"pending_out"` (we sent it) or `"pending_in"` (they sent it).
    #[serde(default)]
    pub subscription: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RemoveFriendRequestBody {
    pub puuid: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SendFriendRequestBody {
    pub game_name: String,
    pub game_tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatParticipantsResponse {
    pub participants: Vec<ChatParticipant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatParticipant {
    pub cid: String,
    pub game_name: String,
    pub game_tag: String,
    pub muted: bool,
    pub name: String,
    pub pid: String,
    pub puuid: String,
    pub region: String,
}

// ===== Player Settings (Ares.PlayerSettings) =====
// Local endpoint: GET /player-preferences/v1/data-json/Ares.PlayerSettings
// Auth: Basic (lockfile) - same as chat endpoints.

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerSettingsResponse {
    pub data: PlayerSettingsData,
    #[serde(default)]
    pub modified: i64,
    #[serde(rename = "type", default)]
    pub settings_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerSettingsData {
    #[serde(rename = "actionMappings", default)]
    pub action_mappings: Vec<ActionMapping>,
    #[serde(rename = "boolSettings", default)]
    pub bool_settings: Vec<BoolSetting>,
    #[serde(rename = "floatSettings", default)]
    pub float_settings: Vec<FloatSetting>,
    #[serde(rename = "intSettings", default)]
    pub int_settings: Vec<IntSetting>,
    #[serde(rename = "stringSettings", default)]
    pub string_settings: Vec<StringSetting>,
    #[serde(rename = "roamingSetttingsVersion", default)]
    pub roaming_settings_version: i64,
}

/// Shape of WindowsClient/BackupKeybinds.json (keybinds are stored locally,
/// separate from the cloud roaming settings).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeybindsFile {
    #[serde(rename = "actionMappings", default)]
    pub action_mappings: Vec<ActionMapping>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionMapping {
    #[serde(default)]
    pub alt: bool,
    #[serde(rename = "bindIndex", default)]
    pub bind_index: i64,
    #[serde(rename = "characterName", default)]
    pub character_name: String,
    #[serde(default)]
    pub cmd: bool,
    #[serde(default)]
    pub ctrl: bool,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub shift: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoolSetting {
    #[serde(rename = "settingEnum")]
    pub setting_enum: String,
    pub value: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FloatSetting {
    #[serde(rename = "settingEnum")]
    pub setting_enum: String,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntSetting {
    #[serde(rename = "settingEnum")]
    pub setting_enum: String,
    pub value: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StringSetting {
    #[serde(rename = "settingEnum")]
    pub setting_enum: String,
    pub value: String,
}

// ---- Storefront / Shop ----
// Currency UUIDs
pub const VP_CURRENCY_ID: &str = "85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741";
pub const RADIANITE_CURRENCY_ID: &str = "e59aa87c-4cbf-517a-5983-6e81511be9b7";
pub const KINGDOM_CURRENCY_ID: &str = "85ca954a-41f2-ce94-9b45-8ca3dd39a00d";

// Riot raw storefront response (only the fields we need)
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct StorefrontResponse {
    pub skins_panel_layout: SkinsPanelLayout,
    pub bonus_store: Option<BonusStore>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct SkinsPanelLayout {
    pub single_item_store_offers: Vec<StoreOffer>,
    #[serde(rename = "SingleItemOffersRemainingDurationInSeconds")]
    pub single_item_offers_remaining_duration_in_seconds: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct StoreOffer {
    #[serde(rename = "OfferID")]
    pub offer_id: String,
    pub cost: std::collections::HashMap<String, i64>,
    pub rewards: Vec<OfferReward>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct OfferReward {
    #[serde(rename = "ItemTypeID")]
    #[allow(dead_code)]
    pub item_type_id: String,
    #[serde(rename = "ItemID")]
    pub item_id: String,
    #[allow(dead_code)]
    pub quantity: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BonusStore {
    pub bonus_store_offers: Vec<BonusOffer>,
    #[serde(rename = "BonusStoreRemainingDurationInSeconds")]
    pub bonus_store_remaining_duration_in_seconds: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct BonusOffer {
    #[serde(rename = "BonusOfferID")]
    pub bonus_offer_id: String,
    pub offer: StoreOffer,
    pub discount_percent: i64,
    pub discount_costs: std::collections::HashMap<String, i64>,
    pub is_seen: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct WalletResponse {
    pub balances: std::collections::HashMap<String, i64>,
}

// Frontend return structs (snake_case)
#[derive(Debug, Clone, Serialize)]
pub struct ShopOffer {
    pub offer_id: String,
    pub skin_level_id: String,
    pub vp_cost: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct NightMarketOffer {
    pub offer_id: String,
    pub skin_level_id: String,
    pub vp_cost: i64,
    pub discounted_cost: i64,
    pub discount_percent: i64,
    pub is_seen: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StorefrontData {
    pub daily_offers: Vec<ShopOffer>,
    pub daily_remaining_seconds: i64,
    pub night_market: Option<Vec<NightMarketOffer>>,
    pub night_market_remaining_seconds: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WalletData {
    pub vp: i64,
    pub radianite: i64,
    pub kingdom: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_coregame(json: &str) -> CoregameMatch {
        serde_json::from_str(json).expect("coregame json")
    }

    #[test]
    fn game_pod_trace_reads_both_match_phases_and_accepts_missing_fields() {
        let pod = "aresriot.aws-euc1-prod.eu-gp-frankfurt-1";
        let raw = serde_json::json!({
            "MapID": "/Game/Maps/Ascent/Ascent", "QueueID": "competitive",
            "Players": [], "GamePodID": pod
        });
        let core: CoregameMatch = serde_json::from_value(raw.clone()).unwrap();
        let pre: PregameMatch = serde_json::from_value(raw).unwrap();
        assert_eq!(core.game_pod_id.as_deref(), Some(pod));
        assert_eq!(pre.game_pod_id.as_deref(), Some(pod));
        let state = GameState {
            game_pod_id: core.game_pod_id,
            ..Default::default()
        };
        assert_eq!(serde_json::to_value(state).unwrap()["game_pod_id"], pod);
        let legacy = parse_coregame(r#"{"MapID":"Ascent","Players":[]}"#);
        assert!(legacy.game_pod_id.is_none());
        let legacy_pre: PregameMatch = serde_json::from_str(
            r#"{"MapID":"Ascent","QueueID":"competitive"}"#,
        )
        .unwrap();
        assert!(legacy_pre.game_pod_id.is_none());
    }

    #[test]
    fn live_match_has_not_ended() {
        let m = parse_coregame(
            r#"{"MapID":"/Game/Maps/Ascent/Ascent","Players":[],"State":"IN_PROGRESS","PostGameDetails":null}"#,
        );
        assert!(!m.has_ended());
    }

    #[test]
    fn post_game_details_means_ended() {
        let m = parse_coregame(
            r#"{"MapID":"/Game/Maps/Ascent/Ascent","Players":[],"State":"IN_PROGRESS","PostGameDetails":{"MatchID":"abc"}}"#,
        );
        assert!(m.has_ended());
    }

    #[test]
    fn non_in_progress_state_means_ended() {
        let m = parse_coregame(
            r#"{"MapID":"/Game/Maps/Ascent/Ascent","Players":[],"State":"POST_GAME"}"#,
        );
        assert!(m.has_ended());
    }

    #[test]
    fn missing_state_is_not_ended() {
        let m = parse_coregame(r#"{"MapID":"/Game/Maps/Ascent/Ascent","Players":[]}"#);
        assert!(!m.has_ended());
        assert!(m.queue_id.is_empty());
        assert!(m.mode_id.is_none());
    }

    #[test]
    fn coregame_keeps_queue_and_mode_when_present() {
        let m = parse_coregame(
            r#"{"MapID":"/Game/Maps/Jam/Jam","Players":[],"QueueID":"swiftplay","ModeID":"/Game/GameModes/Swiftplay/SwiftplayGameMode_C","ProvisioningFlow":"Matchmaking","MatchmakingData":{"QueueID":"swiftplay"}}"#,
        );
        assert_eq!(m.queue_id, "swiftplay");
        assert_eq!(
            m.mode_id.as_deref(),
            Some("/Game/GameModes/Swiftplay/SwiftplayGameMode_C")
        );
        assert_eq!(
            m.matchmaking_data.as_ref().map(|d| d.queue_id.as_str()),
            Some("swiftplay")
        );
    }

    #[test]
    fn presence_private_keeps_queue_while_ingame() {
        let raw = r#"{
            "sessionLoopState":"INGAME",
            "queueId":"swiftplay",
            "partyState":"DEFAULT",
            "partySize":2,
            "provisioningFlow":"Matchmaking",
            "partyOwnerMatchScoreAllyTeam":6,
            "partyOwnerMatchScoreEnemyTeam":4,
            "partyOwnerMatchMap":"/Game/Maps/Jam/Jam"
        }"#;
        let pd: PresencePrivate = serde_json::from_str(raw).expect("presence");
        assert_eq!(pd.queue_id.as_deref(), Some("swiftplay"));
        assert_eq!(pd.party_state.as_deref(), Some("DEFAULT"));
        assert_eq!(pd.party_size, Some(2));
        assert_eq!(pd.party_owner_match_map.as_deref(), Some("/Game/Maps/Jam/Jam"));
    }

    #[test]
    fn presence_private_reads_nested_matchmaking() {
        let raw = r#"{
            "isValid": true,
            "matchPresenceData": {
                "sessionLoopState": "MENUS",
                "queueId": "competitive",
                "provisioningFlow": "Matchmaking"
            },
            "partyPresenceData": {
                "partyState": "MATCHMAKING",
                "partySize": 2,
                "partyId": "party-1",
                "queueEntryTime": "2026.10.18-12.00.00"
            }
        }"#;
        let pd: PresencePrivate = serde_json::from_str(raw).expect("presence");
        assert_eq!(pd.session_loop_state.as_deref(), Some("MENUS"));
        assert_eq!(pd.queue_id.as_deref(), Some("competitive"));
        assert_eq!(pd.party_state.as_deref(), Some("MATCHMAKING"));
        assert_eq!(pd.party_size, Some(2));
        assert_eq!(pd.party_id.as_deref(), Some("party-1"));
        assert_eq!(pd.provisioning_flow.as_deref(), Some("Matchmaking"));
        assert_eq!(
            pd.queue_entry_time.as_deref(),
            Some("2026.10.18-12.00.00")
        );
    }

    #[test]
    fn presence_private_ignores_unexpected_score_type() {
        let raw = r#"{"sessionLoopState":"MENUS","queueId":"competitive","partyOwnerMatchScoreAllyTeam":"nope"}"#;
        let pd: PresencePrivate = serde_json::from_str(raw).expect("presence");
        assert_eq!(pd.queue_id.as_deref(), Some("competitive"));
        assert!(pd.party_owner_match_score_ally_team.is_none());
    }

    #[test]
    fn parses_bonsai_bloomline_on_coregame_and_match_details() {
        let cg = parse_coregame(
            r#"{
                "MapID": "/Game/Maps/Ascent/Ascent",
                "Players": [{
                    "Subject": "p1",
                    "CharacterID": "add6443a-41bd-e414-f6ad-e58d267f4e95",
                    "TeamID": "Blue",
                    "bonsaiBloomline": {
                        "bloomlineShortLevel": 7,
                        "bloomlineFlourishID": "00000000-0000-0000-0000-000000000000"
                    }
                }]
            }"#,
        );
        let bl = cg.players[0].bonsai_bloomline.as_ref().expect("bloomline");
        assert_eq!(bl.bloomline_short_level, Some(7));
        assert_eq!(bl.bloomline_long_level, None);

        let md: MatchDetailsResponse = serde_json::from_str(
            r#"{
                "players": [{
                    "subject": "p1",
                    "bonsaiBloomline": {
                        "bloomlineLongLevel": 24
                    }
                }]
            }"#,
        )
        .expect("match details");
        let mp = &md.players.unwrap()[0];
        assert_eq!(
            mp.bonsai_bloomline.as_ref().and_then(|b| b.bloomline_long_level),
            Some(24)
        );
    }

    #[test]
    fn parses_bloomline_player_response() {
        let raw = r#"{
            "Subject": "p1",
            "Bonsais": [
                {
                    "BonsaiID": "add6443a-41bd-e414-f6ad-e58d267f4e95",
                    "Flourish": {
                        "ShortLevel": 11,
                        "PreviousShortLevel": 10,
                        "LongLevel": 21,
                        "Points": 58881
                    },
                    "TrackProgressList": [{ "TrackID": "t1", "TrackLevel": 21 }]
                },
                {
                    "BonsaiID": "601dbbe7-43ce-be57-2a40-4abd24953621",
                    "Flourish": {},
                    "TrackProgressList": [{ "TrackID": "t2" }]
                }
            ]
        }"#;
        let resp: BloomlinePlayerResponse = serde_json::from_str(raw).expect("bloomline resp");
        assert_eq!(resp.bonsais.len(), 2);
        let jett = &resp.bonsais[0];
        assert_eq!(jett.bonsai_id, "add6443a-41bd-e414-f6ad-e58d267f4e95");
        let f = jett.flourish.as_ref().expect("flourish");
        assert_eq!(f.short_level, 11);
        assert_eq!(f.previous_short_level, 10);
        assert_eq!(f.long_level, 21);
        assert_eq!(jett.track_progress_list[0].track_level, 21);
    }
}
