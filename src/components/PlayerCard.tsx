import type { PlayerData } from "../lib/types";
import { CachedImage } from "./CachedImage";
import { AGENT_COLORS, RANK_TIERS, PARTY_COLORS, AUTHOR_PUUID, AUTHOR_NAME_CLASS } from "../lib/constants";
import { getLocalizedRank, useI18n } from "../lib/i18n";
import { useAssetsStore } from "../stores/assetsStore";
import { usePanelStore } from "../stores/panelStore";
import { usePlayerStatsStore } from "../stores/playerStatsStore";
import { useState, useEffect } from "react";
import { AuthorCrown } from "./AuthorCrown";
import { EncounterCount } from "./EncounterCount";
import { OverlayUserMark } from "./OverlayUserMark";
import { isHiddenName, useTrackerUserMark } from "../stores/overlayUsersStore";
import { ChartColumn, History, LoaderCircle, StickyNote } from "lucide-react";
import { noteFor, usePlayerNotesStore } from "../stores/playerNotesStore";

interface Props {
  player: PlayerData;
  /** 1-based team slot (for anonymous "Player N" labels). */
  slotIndex?: number;
}

export function PlayerCard({ player, slotIndex = 1 }: Props) {
  const { t, locale } = useI18n();
  const { getAgentIcon } = useAssetsStore();
  const { openPlayer, openStats, selectedPlayer, panelType } = usePanelStore();
  const { getStats, fetchStats, isLoading, retryAfter } = usePlayerStatsStore();
  const note = usePlayerNotesStore((s) => noteFor(s.notes, player.puuid));

  // Check if this player is currently selected (viewing skins)
  const isSelected = panelType === "player" && selectedPlayer?.puuid === player.puuid;

  const agentColor = AGENT_COLORS[player.agent?.toLowerCase()] || "#768079";
  const rankColor = RANK_TIERS[player.rank_tier]?.[1] || "#768079";
  const rankName = getLocalizedRank(player.rank_tier, locale);
  const partyIndex = player.party.startsWith("Grup-") || player.party.startsWith("Group-") ? parseInt(player.party.split("-")[1]) - 1 : -1;
  const partyColor = partyIndex >= 0 ? PARTY_COLORS[partyIndex % 4] : null;
  const agentIcon = player.agent ? getAgentIcon(player.agent) : null;
  const previousAgentIcon = player.previous_encounter_agent ? getAgentIcon(player.previous_encounter_agent) : null;
  const previousAgentName = player.previous_encounter_agent
    ? player.previous_encounter_agent.charAt(0).toUpperCase() + player.previous_encounter_agent.slice(1)
    : null;

  const agentLabel = player.agent
    ? player.agent.charAt(0).toUpperCase() + player.agent.slice(1)
    : null;
  const agentLongLevel = player.agent_long_level ?? 0;
  const agentActLevel = player.agent_level ?? 0;
  const agentBadgeLevel = agentLongLevel > 0 ? agentLongLevel : agentActLevel;
  const agentTitle = (() => {
    if (!agentLabel) return undefined;
    if (agentLongLevel > 0 && agentActLevel > 0) {
      return t("player.agentLevelWithAct", {
        agent: agentLabel,
        long: agentLongLevel,
        short: agentActLevel,
      });
    }
    if (agentLongLevel > 0) {
      return t("player.agentLevelTooltip", {
        agent: agentLabel,
        level: agentLongLevel,
      });
    }
    if (agentActLevel > 0) {
      return t("player.agentLevelActOnly", {
        agent: agentLabel,
        short: agentActLevel,
      });
    }
    return agentLabel;
  })();

  const statusColor = player.locked ? "bg-success" : player.agent ? "bg-warning" : "bg-dim";
  const stats = getStats(player.puuid);
  const loading = isLoading(player.puuid);
  const hasStats = !!stats;

  // Soft player-card banner (wide art) behind the row — does not cover names.
  // Media path is wideart.png (not wide.png) per valorant-api.
  const cardBannerUrl = player.player_card_id
    ? `https://media.valorant-api.com/playercards/${player.player_card_id}/wideart.png`
    : null;

  // Hidden Riot ID: backend uses agent name when known; before agent select
  // the name is empty — match in-game "Player 1" / "1. Oyuncu" labeling.
  // `name_from_history` means Riot hid the id but we recalled it from a past match.
  const fromHistory = !!player.name_from_history;
  const isAuthor = player.puuid.toLowerCase() === AUTHOR_PUUID;
  const isOverlayUser = useTrackerUserMark(
    player.puuid,
    isHiddenName(player.name, fromHistory),
  );
  const displayName = (() => {
    const raw = (player.name || "").trim();
    if (raw) return raw;
    if (player.agent) {
      return player.agent.charAt(0).toUpperCase() + player.agent.slice(1);
    }
    return t("player.anonymousSlot", { n: slotIndex });
  })();
  const nameTitle = isAuthor
    ? t("player.authorHint")
    : fromHistory
      ? t("player.rememberedNameHint", { name: displayName })
      : displayName;

  // Rate limit logic (force re-render every second if active to update tooltip/state)
  const now = Date.now();
  const isRateLimited = retryAfter > now;
  const rateLimitRemaining = isRateLimited ? Math.ceil((retryAfter - now) / 1000) : 0;

  // Force update component when rate limit is active (for countdown)
  const [, setTick] = useState(0);
  const [fetchError, setFetchError] = useState(false);

  useEffect(() => {
    if (isRateLimited) {
      const timer = setInterval(() => setTick((t) => t + 1), 1000);
      return () => clearInterval(timer);
    }
  }, [isRateLimited]);

  const handleStatsClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (loading) return;

    // Cached player opens immediately, even while other clicks are cooling down.
    if (hasStats) {
      openStats(player);
      return;
    }

    if (isRateLimited) return;

    await fetchStats(player.puuid);
    const newState = usePlayerStatsStore.getState();
    const newStats = newState.getStats(player.puuid);
    const newError = newState.getError(player.puuid);

    if (newStats && !newError) {
      openStats(player);
    } else if (newState.retryAfter <= Date.now()) {
      setFetchError(true);
      setTimeout(() => setFetchError(false), 2000);
    }
  };

  return (
    <div
      className={`group/row relative flex items-center h-10 px-2 rounded-md overflow-hidden transition-colors cursor-pointer ${
        isSelected
          ? "bg-accent-cyan/20 ring-1 ring-accent-cyan/40"
          : player.is_me
            ? "bg-[#1e2a36]"
            : "bg-card hover:bg-card-hover"
      }`}
      onClick={() => openPlayer(player)}
    >
      {/* Soft player-card banner — stronger wash when this row is selected.
          Parent opacity multiplies softOpacity so selection updates without remount. */}
      {cardBannerUrl && (
        <>
          <div
            className={`pointer-events-none absolute inset-0 transition-[opacity,filter] duration-300 ${
              isSelected
                ? "opacity-100 saturate-[0.95] brightness-105"
                : "opacity-[0.55] saturate-[0.7] brightness-95 group-hover/row:opacity-[0.7]"
            }`}
          >
            <CachedImage
              src={cardBannerUrl}
              alt=""
              silent
              softOpacity={0.4}
              className="absolute inset-0 h-full w-full object-cover object-[center_30%] select-none"
            />
          </div>
          {/* Tint toward panel colors — lighter when selected so art reads more clearly */}
          <div
            className={`pointer-events-none absolute inset-0 bg-gradient-to-r transition-colors duration-300 ${
              isSelected
                ? "from-[#1a242d]/65 via-[#1a242d]/42 to-[#1a242d]/22"
                : "from-[#1a242d]/88 via-[#1a242d]/72 to-[#1a242d]/55"
            }`}
            aria-hidden
          />
          <div
            className={`pointer-events-none absolute inset-0 transition-colors duration-300 ${
              isSelected ? "bg-[#0f1923]/05" : "bg-[#0f1923]/18"
            }`}
            aria-hidden
          />
        </>
      )}

      {/* Party indicator */}
      {partyColor && (
        <div
          className="absolute left-0.5 top-1/2 z-10 -translate-y-1/2 w-0.75 h-7 rounded-sm"
          style={{ backgroundColor: partyColor }}
        />
      )}

      {/* Agent icon or status dot */}
      {/* Agent name lives in the tooltip; the icon carries it visually. */}
      <div
        className="relative z-10 w-7 h-7 flex items-center justify-center ml-1 mr-1.5"
        title={agentTitle}
      >
        {agentIcon ? (
          <>
            <CachedImage
              src={agentIcon}
              alt={player.agent}
              className="w-6 h-6 rounded-full object-cover"
              style={{
                boxShadow: `0 0 8px ${agentColor}40`,
                border: `1.5px solid ${agentColor}60`,
              }}
            />
            {agentBadgeLevel > 0 && (
              <span
                className={`pointer-events-none absolute -bottom-0.5 -right-0.5 min-w-[14px] h-[13px] px-0.5 rounded-full bg-[#0d1117]/95 border text-[8px] font-bold tabular-nums leading-none flex items-center justify-center shadow-[0_1px_3px_rgba(0,0,0,0.9)] ${
                  agentBadgeLevel >= 20
                    ? "text-accent-gold border-accent-gold/60"
                    : agentBadgeLevel >= 10
                      ? "text-accent-cyan border-accent-cyan/60"
                      : "text-primary/90 border-white/25"
                }`}
              >
                {agentBadgeLevel}
              </span>
            )}
          </>
        ) : (
          <div className={`w-2 h-2 rounded-full ${statusColor}`} />
        )}
      </div>

      {/* Name — recalled ids stay visually distinct from a live Riot ID */}
      <span className="relative z-10 flex-1 min-w-0 flex items-center gap-0.5">
        <span
          title={nameTitle}
          className={`min-w-0 text-xs truncate drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
            isAuthor
              ? AUTHOR_NAME_CLASS
              : fromHistory
                ? `italic font-medium underline decoration-dotted underline-offset-2 decoration-white/30 ${
                    player.is_me ? "text-accent-gold/75" : "text-secondary"
                  }`
                : `font-semibold ${
                    player.is_me
                      ? "text-accent-gold"
                      : !player.name?.trim() && !player.agent
                        ? "text-secondary italic"
                        : "text-primary"
                  }`
          }`}
        >
          {displayName}
        </span>
        {!player.is_me && <EncounterCount count={player.times_seen} />}
        {isAuthor && <AuthorCrown className="w-2.5 h-2.5 text-accent-gold drop-shadow-[0_0_4px_rgba(236,178,46,0.7)]" title={t("player.authorHint")} />}
        {isOverlayUser && <OverlayUserMark title={t("player.overlayUserHint")} />}
        {fromHistory && (
          <History className={`shrink-0 w-2.5 h-2.5 opacity-55 ${
              player.is_me ? "text-accent-gold/70" : "text-secondary"
            }`} strokeWidth={2.4} aria-hidden />
        )}
        {note && (
          <span title={note} className="shrink-0 inline-flex">
            <StickyNote className="w-2.5 h-2.5 text-accent-gold/80" aria-hidden />
          </span>
        )}
      </span>

      {/* Level - left of stats button, tries initial data then stats data */}
      {(player.level > 0 || (stats?.account_level ?? 0) > 0) && (
        <span className="relative z-10 text-[10px] text-secondary/80 mr-2 group-hover/row:text-primary transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
          {t("player.level")} {player.level > 0 ? player.level : (stats?.account_level ?? 0)}
        </span>
      )}

      {/* Previous encounter agent */}
      {player.previous_encounter && previousAgentIcon && previousAgentName && (
        <div
          className="relative z-10 mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-accent-cyan/35 bg-black/30 shadow-[0_0_10px_rgba(0,212,170,0.18)]"
          title={`${t(`player.recentEncounter${player.previous_encounter}`)}${player.previous_encounter_was_enemy ? t("player.encounterEnemySuffix") : ""} • ${t("player.previousAgent", { agent: previousAgentName })}`}
        >
          <CachedImage
            src={previousAgentIcon}
            alt={previousAgentName}
            className="h-5 w-5 rounded-full object-cover"
          />
        </div>
      )}

      {/* Stats button */}
      <button
        onClick={handleStatsClick}
        disabled={loading || (isRateLimited && !hasStats)}
        className={`relative z-10 p-1 mr-1 rounded transition-colors group flex items-center justify-center ${
          loading
            ? "cursor-wait opacity-70"
            : isRateLimited && !hasStats
              ? "opacity-50 cursor-not-allowed text-warning"
              : hasStats
                ? "hover:bg-accent-cyan/20 cursor-pointer"
                : "opacity-50 hover:opacity-100 hover:bg-accent-cyan/20 cursor-pointer"
        }`}
        title={
          loading
            ? t("stats.loading")
            : isRateLimited && !hasStats
              ? t("stats.wait", { seconds: rateLimitRemaining })
              : t("stats.title")
        }
      >
        {loading ? (
          <LoaderCircle className="w-3.5 h-3.5 animate-spin text-dim" />
        ) : isRateLimited && !hasStats ? (
          <span className="text-[9px] font-bold text-warning">{rateLimitRemaining}</span>
        ) : (
          <ChartColumn className={`w-3.5 h-3.5 transition-colors ${
              fetchError
                ? "text-red-500"
                : hasStats
                    ? "text-accent-cyan group-hover:text-accent-cyan/80"
                    : "text-dim group-hover:text-accent-cyan/80"
            }`} strokeWidth={2.4} />
        )}
      </button>

      {/* Rank */}
      {player.rank_tier > 0 && (
        <span
          className="relative z-10 font-display text-[12px] font-semibold drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
          style={{ color: rankColor }}
        >
          {rankName}
        </span>
      )}
    </div>
  );
}
