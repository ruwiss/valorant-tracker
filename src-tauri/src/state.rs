use crate::api::types::{AgentMasteryEntry, FrequentTeammatesResponse, PlayerSkinData};
use crate::recent_form::RecentFormResponse;
use crate::api::ValorantAPI;
use parking_lot::RwLock;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

#[derive(Clone)]
pub struct EncounterPlayer {
    pub agent: String,
    pub was_enemy: bool,
}

pub struct AppState {
    pub api: Arc<ValorantAPI>,
    pub http_client: reqwest::Client,
    pub auto_lock_agent: Arc<RwLock<Option<String>>>,
    pub auto_lock_delay_ms: Arc<RwLock<u64>>,
    /// Set by `cancel_autolock`. The in-flight sequence checks it between sleeps.
    pub autolock_cancel: Arc<AtomicBool>,
    /// Match id whose lock the user cancelled. Stops the next poll from arming again.
    pub autolock_skip_match: Arc<RwLock<Option<String>>>,
    // Cache for party detection - persists across pregame->ingame transition
    pub cached_parties: RwLock<HashMap<String, String>>,
    // Track which match the party cache belongs to
    pub cached_parties_match_id: RwLock<Option<String>>,
    // Track if we're in an active game session (pregame or ingame)
    pub in_game_session: RwLock<bool>,
    // Cache for players whose match history has been fetched this game session
    pub fetched_history_players: RwLock<HashSet<String>>,
    // Throttle history-based party detection so a transient failure is retried
    // without hammering match-history every 1s poll.
    pub last_party_history_fetch: RwLock<Option<std::time::Instant>>,
    // How many presence/own-party passes we have run this match. A late
    // presence can upgrade a Solo, but we must not hit GLZ every 1s poll.
    pub party_presence_passes: RwLock<u32>,
    // Cache for player loadouts - puuid -> skins
    pub cached_loadouts: RwLock<HashMap<String, PlayerSkinData>>,
    pub loadouts_match_id: RwLock<Option<String>>,
    // Rank cache (puuid -> competitive tier). Pregame CompetitiveTier and MMR
    // fallbacks are stored here so coregame can keep showing ranks even when
    // SeasonalBadgeInfo.Rank is zeroed by Riot.
    pub cached_ranks: RwLock<HashMap<String, i32>>,
    // Puuids we already attempted MMR for this match (avoids re-fetch spam
    // when a player truly has no competitive tier).
    pub ranks_mmr_fetched: RwLock<HashSet<String>>,
    pub cached_ranks_match_id: RwLock<Option<String>>,
    // Track if the background connection supervisor (connect + watch + reconnect + autolock) is running
    pub supervisor_started: RwLock<bool>,
    // User paused match watching - supervisor stops polling/autolock while true
    pub is_paused: RwLock<bool>,
    // Debounce: consecutive idle responses needed before transitioning from pregame/ingame to idle
    pub consecutive_idle_count: RwLock<u32>,
    // Debounce: consecutive MENUS presence readings before treating the match as ended.
    // A single false MENUS (stale presence) would otherwise skip coregame forever.
    pub consecutive_menus_count: RwLock<u32>,
    // Last known game state string for debounce logic ("idle" | "pregame" | "ingame")
    pub last_known_state: RwLock<String>,
    // Last full GameState snapshot (used during idle debounce so UI/Discord keep
    // map+score instead of a blank "ingame" / 0-0 payload).
    pub last_full_game_state: RwLock<Option<crate::api::types::GameState>>,
    pub map_agent_preferences: Arc<RwLock<HashMap<String, String>>>,

    // --- RECENT ENCOUNTER TRACKING ---
    // Stores PUUID -> agent/team info from previous matches (max 2)
    pub match_history: RwLock<VecDeque<HashMap<String, EncounterPlayer>>>,
    // Current match tracking to know when to push to history
    pub current_match_id: RwLock<Option<String>>,
    pub current_match_players: RwLock<HashMap<String, EncounterPlayer>>,
    pub current_match_seen_ingame: RwLock<bool>,
    /// Lifetime encounter counts for this match were already written.
    /// Stops a second bump when the next match id arrives after idle.
    pub current_match_tallied: RwLock<bool>,

    // Settings presets store. Lazy-initialized in setup() once app_data_dir is known.
    pub presets: RwLock<Option<Arc<crate::presets::PresetStore>>>,
    // A preset "armed" to auto-apply on the next fresh connection (next game
    // launch / account login). Holds (preset_id, backup_label).
    pub armed_preset: RwLock<Option<crate::state::ArmedPreset>>,

    // Discord Rich Presence integration (mirrors map/score into Discord profile).
    pub discord: Arc<crate::discord::DiscordPresence>,

    // Last completed match recap (idle screen). Refreshed on connect / match end.
    pub last_match: RwLock<Option<crate::api::types::LastMatch>>,

    // On-demand "who do they queue with" scan (player panel).
    pub frequent_teammates_cache: RwLock<HashMap<String, (Instant, FrequentTeammatesResponse)>>,
    pub last_frequent_lookup: RwLock<Option<std::time::Instant>>,
    pub frequent_lookup_busy: AtomicBool,

    // On-demand recent competitive form (stats button). Same PD budget as
    // frequent-teammate scans — the two must not burst at once.
    pub recent_form_cache: RwLock<HashMap<String, RecentFormResponse>>,
    pub last_recent_form_lookup: RwLock<Option<std::time::Instant>>,
    pub recent_form_busy: AtomicBool,

    // Agent Mastery (`bloomline/v0/players/{puuid}`) cache with TTL.
    // Shared between live-roster background enrichment and PlayerPanel/StatsPanel.
    pub cached_mastery: Arc<RwLock<HashMap<String, (Instant, Vec<AgentMasteryEntry>)>>>,
    // Tracks which PUUIDs already have a background mastery fetch queued/done for
    // the current match so repeated 1s polls never re-spawn fetches.
    pub mastery_queued_match_id: RwLock<Option<String>>,
    pub mastery_queued_puuids: RwLock<HashSet<String>>,

    /// Page says the chat panel is closed and we are not in a match. The hidden
    /// overlay does not trust this: WebView timers are frozen, so the flag goes
    /// stale. Locale below is still updated from the page.
    pub chat_alerts_enabled: AtomicBool,
    pub chat_alert_locale: RwLock<String>,
    /// False while F2 has hidden the overlay. WebView2 timers are frozen then,
    /// so message sound and toasts have to come from the Rust side.
    pub webview_visible: AtomicBool,
}

#[derive(Clone)]
pub struct ArmedPreset {
    pub id: String,
    pub backup_label: String,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            api: Arc::new(ValorantAPI::new()),
            http_client: reqwest::Client::builder()
                .pool_idle_timeout(std::time::Duration::from_secs(60))
                .pool_max_idle_per_host(50)
                .build()
                .unwrap_or_default(),
            auto_lock_agent: Arc::new(RwLock::new(None)),
            auto_lock_delay_ms: Arc::new(RwLock::new(6000)),
            autolock_cancel: Arc::new(AtomicBool::new(false)),
            autolock_skip_match: Arc::new(RwLock::new(None)),
            cached_parties: RwLock::new(HashMap::new()),
            cached_parties_match_id: RwLock::new(None),
            in_game_session: RwLock::new(false),
            fetched_history_players: RwLock::new(HashSet::new()),
            last_party_history_fetch: RwLock::new(None),
            party_presence_passes: RwLock::new(0),
            cached_loadouts: RwLock::new(HashMap::new()),
            loadouts_match_id: RwLock::new(None),
            cached_ranks: RwLock::new(HashMap::new()),
            ranks_mmr_fetched: RwLock::new(HashSet::new()),
            cached_ranks_match_id: RwLock::new(None),
            supervisor_started: RwLock::new(false),
            is_paused: RwLock::new(false),
            consecutive_idle_count: RwLock::new(0),
            consecutive_menus_count: RwLock::new(0),
            last_known_state: RwLock::new("idle".to_string()),
            last_full_game_state: RwLock::new(None),
            map_agent_preferences: Arc::new(RwLock::new(HashMap::new())),

            match_history: RwLock::new(VecDeque::with_capacity(2)),
            current_match_id: RwLock::new(None),
            current_match_players: RwLock::new(HashMap::new()),
            current_match_seen_ingame: RwLock::new(false),
            current_match_tallied: RwLock::new(false),

            presets: RwLock::new(None),
            armed_preset: RwLock::new(None),
            discord: Arc::new(crate::discord::DiscordPresence::new()),
            last_match: RwLock::new(None),
            frequent_teammates_cache: RwLock::new(HashMap::new()),
            last_frequent_lookup: RwLock::new(None),
            frequent_lookup_busy: AtomicBool::new(false),
            recent_form_cache: RwLock::new(HashMap::new()),
            last_recent_form_lookup: RwLock::new(None),
            recent_form_busy: AtomicBool::new(false),
            cached_mastery: Arc::new(RwLock::new(HashMap::new())),
            mastery_queued_match_id: RwLock::new(None),
            mastery_queued_puuids: RwLock::new(HashSet::new()),
            chat_alerts_enabled: AtomicBool::new(false),
            chat_alert_locale: RwLock::new("tr".to_string()),
            webview_visible: AtomicBool::new(true),
        }
    }
}
