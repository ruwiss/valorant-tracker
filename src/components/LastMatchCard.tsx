import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { CachedImage } from "./CachedImage";
import { useAssetsStore } from "../stores/assetsStore";
import { useLastMatchStore } from "../stores/lastMatchStore";
import { useGameStore } from "../stores/gameStore";
import { useChatStore } from "../stores/chatStore";
import { usePanelStore } from "../stores/panelStore";
import { AGENT_COLORS, RANK_TIERS, PARTY_COLORS, AUTHOR_PUUID, AUTHOR_NAME_CLASS } from "../lib/constants";
import { getLocalizedRank, useI18n } from "../lib/i18n";
import type { LastMatchPlayer } from "../lib/types";
import { AuthorCrown } from "./AuthorCrown";
import { EncounterCount } from "./EncounterCount";
import { OverlayUserMark } from "./OverlayUserMark";
import { isHiddenName, useTrackerUserMark } from "../stores/overlayUsersStore";
import { Check, ChevronDown, ChevronUp, Clock, LoaderCircle, StickyNote, UserPlus } from "lucide-react";
import { noteFor, usePlayerNotesStore } from "../stores/playerNotesStore";

function parseRiotId(name: string): { gameName: string; gameTag: string } | null {
  const hash = name.lastIndexOf("#");
  if (hash <= 0 || hash >= name.length - 1) return null;
  const gameName = name.slice(0, hash).trim();
  const gameTag = name.slice(hash + 1).trim();
  if (!gameName || !gameTag) return null;
  return { gameName, gameTag };
}

function queueLabel(queueId: string, t: (key: string) => string): string {
  const key = `queue.${queueId.toLowerCase()}`;
  const label = t(key);
  return label === key ? queueId : label;
}

function formatAgo(ms: number, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (!ms) return "";
  const delta = Date.now() - ms;
  if (delta < 60_000) return t("lastMatch.justNow");
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 60) return t("lastMatch.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("lastMatch.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  return t("lastMatch.daysAgo", { n: days });
}

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) return "";
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function LastMatchPlayerRow({
  player,
  slotIndex,
  showPlacement,
}: {
  player: LastMatchPlayer;
  slotIndex: number;
  showPlacement?: boolean;
}) {
  const { t, locale } = useI18n();
  const getAgentIcon = useAssetsStore((s) => s.getAgentIcon);
  const openPlayer = usePanelStore((s) => s.openPlayer);
  const friends = useChatStore((s) => s.friends);
  const outgoingRequests = useChatStore((s) => s.outgoingRequests);
  const sendFriendRequest = useChatStore((s) => s.sendFriendRequest);
  const [copied, setCopied] = useState(false);
  const [adding, setAdding] = useState(false);

  const agentColor = AGENT_COLORS[player.agent?.toLowerCase()] || "#768079";
  const rankColor = RANK_TIERS[player.rank_tier]?.[1] || "#768079";
  const rankName = getLocalizedRank(player.rank_tier, locale);
  const agentIcon = player.agent ? getAgentIcon(player.agent) : null;
  const agentLabel = player.agent
    ? player.agent.charAt(0).toUpperCase() + player.agent.slice(1)
    : "";
  const agentLongLevel = player.agent_long_level ?? 0;
  const agentTitle = agentLabel
    ? agentLongLevel > 0
      ? t("player.agentLevelTooltip", { agent: agentLabel, level: agentLongLevel })
      : agentLabel
    : undefined;
  const partyIndex =
    player.party.startsWith("Grup-") || player.party.startsWith("Group-")
      ? parseInt(player.party.split("-")[1], 10) - 1
      : -1;
  const partyColor = partyIndex >= 0 ? PARTY_COLORS[partyIndex % 4] : null;
  const rawName = (player.name || "").trim();
  const fromHistory = !!player.name_from_history;
  const isAuthor = player.puuid.toLowerCase() === AUTHOR_PUUID;
  const isOverlayUser = useTrackerUserMark(player.puuid, isHiddenName(rawName, fromHistory));
  const displayName = rawName || t("player.anonymousSlot", { n: slotIndex });
  const shortName = displayName.includes("#") ? displayName.split("#")[0] : displayName;
  const nameTitle = isAuthor
    ? t("player.authorHint")
    : fromHistory
      ? t("player.rememberedNameHint", { name: displayName })
      : rawName
        ? t("lastMatch.copyName")
        : undefined;
  const riotId = parseRiotId(rawName);
  const isFriend = friends.some((f) => f.puuid === player.puuid);
  const isPending = outgoingRequests.some((r) => r.puuid === player.puuid);
  const canAdd = !player.is_me && !!riotId && !isFriend && !isPending;
  const note = usePlayerNotesStore((s) => noteFor(s.notes, player.puuid));

  const copyName = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!rawName) return;
    try {
      await navigator.clipboard.writeText(rawName);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  };

  const addFriend = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canAdd || !riotId || adding) return;
    // Paint the spinner before the Riot request, which can block the next frame.
    flushSync(() => setAdding(true));
    try {
      await sendFriendRequest(riotId.gameName, riotId.gameTag, player.puuid);
    } finally {
      setAdding(false);
    }
  };

  const openNote = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!player.puuid) return;
    void openPlayer(
      {
        puuid: player.puuid,
        name: rawName || displayName,
        agent: player.agent,
        locked: true,
        party: player.party,
        is_me: player.is_me,
        rank_tier: player.rank_tier,
        rank_rr: 0,
        level: player.level,
        player_card_id: player.player_card_id,
        name_from_history: fromHistory,
        times_seen: player.times_seen,
        agent_long_level: player.agent_long_level,
      },
      "roster",
      { focusNote: true },
    );
  };

  const viewPlayer = () => {
    if (!player.puuid) return;
    void openPlayer({
      puuid: player.puuid,
      name: rawName || displayName,
      agent: player.agent,
      locked: true,
      party: player.party,
      is_me: player.is_me,
      rank_tier: player.rank_tier,
      rank_rr: 0,
      level: player.level,
      player_card_id: player.player_card_id,
      name_from_history: fromHistory,
      times_seen: player.times_seen,
      agent_long_level: player.agent_long_level,
    });
  };

  return (
    <div
      className={`relative h-8 rounded px-1.5 ${
        player.is_me ? "bg-white/[0.04]" : "bg-white/[0.025] cursor-pointer hover:bg-white/[0.05]"
      }`}
      style={{ display: "flex", width: "100%", alignItems: "center", boxSizing: "border-box" }}
      onClick={viewPlayer}
    >
      {partyColor && (
        <div
          className="absolute left-0.5 top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-sm opacity-70"
          style={{ backgroundColor: partyColor }}
        />
      )}

      {showPlacement && (
        <span className="shrink-0 text-center text-[9px] font-bold text-dim/80 tabular-nums" style={{ width: 14 }}>
          {slotIndex}
        </span>
      )}
      <div
        className="relative shrink-0 flex items-center justify-center"
        style={{ width: 20 }}
        title={agentTitle}
      >
        {agentIcon ? (
          <>
            <CachedImage
              src={agentIcon}
              alt={player.agent}
              className="rounded-full object-cover opacity-90"
              style={{ width: 18, height: 18, border: `1px solid ${agentColor}40` }}
            />
            {agentLongLevel > 0 && (
              <span
                className={`pointer-events-none absolute -bottom-1 -right-1 min-w-[12px] h-[11px] px-0.5 rounded-full bg-[#0d1117]/95 border text-[7px] font-bold tabular-nums leading-none flex items-center justify-center ${
                  agentLongLevel >= 20
                    ? "text-accent-gold border-accent-gold/60"
                    : agentLongLevel >= 10
                      ? "text-accent-cyan border-accent-cyan/60"
                      : "text-primary/85 border-white/25"
                }`}
              >
                {agentLongLevel}
              </span>
            )}
          </>
        ) : (
          <div className="w-1.5 h-1.5 rounded-full bg-dim" />
        )}
      </div>
      <div
        className="flex items-center min-w-0"
        style={{ flex: "1 1 0%", minWidth: 0, marginLeft: 6, gap: 3 }}
      >
        <button
          type="button"
          onClick={(e) => void copyName(e)}
          disabled={!rawName}
          title={nameTitle}
          className={`min-w-0 truncate text-[11px] text-left ${
            isAuthor
              ? AUTHOR_NAME_CLASS
              : fromHistory
                ? `italic font-medium underline decoration-dotted underline-offset-2 decoration-white/25 ${
                    player.is_me ? "text-accent-gold/70" : "text-secondary/90 hover:text-secondary"
                  }`
                : `font-medium ${player.is_me ? "text-accent-gold/80" : "text-primary/80 hover:text-primary"}`
          } ${rawName ? "cursor-pointer" : "cursor-default"}`}
        >
          {copied ? t("player.copied") : shortName}
        </button>
        {!player.is_me && <EncounterCount count={player.times_seen} />}
        {isAuthor && (
          <AuthorCrown
            className="w-2.5 h-2.5 shrink-0 text-accent-gold drop-shadow-[0_0_4px_rgba(236,178,46,0.7)]"
            title={t("player.authorHint")}
          />
        )}
        {isOverlayUser && <OverlayUserMark title={t("player.overlayUserHint")} />}
        {note && (
          <span title={note} className="shrink-0 inline-flex">
            <StickyNote className="w-2.5 h-2.5 text-accent-gold/80" aria-hidden />
          </span>
        )}
      </div>

      <div
        className="shrink-0 flex items-center"
        style={{ marginLeft: "auto", gap: 4 }}
      >
        <div className="flex items-center" style={{ gap: 1 }}>
        <div className="flex items-center justify-center" style={{ width: 20 }}>
          {!player.is_me && riotId ? (
            <button
              type="button"
              onClick={(e) => void addFriend(e)}
              disabled={!canAdd || adding}
              title={
                isFriend
                  ? t("lastMatch.alreadyFriend")
                  : isPending
                    ? t("lastMatch.alreadyPending")
                    : t("lastMatch.addFriend")
              }
              className={`flex items-center justify-center rounded-full transition-colors ${
                isFriend
                  ? "text-accent-cyan/40 cursor-default"
                  : isPending
                    ? "text-accent-gold/45 cursor-default"
                    : adding
                      ? "text-accent-cyan cursor-wait"
                      : "text-secondary/80 hover:text-accent-cyan hover:bg-accent-cyan/15 hover:ring-1 hover:ring-accent-cyan/40 cursor-pointer"
              }`}
              style={{ width: 18, height: 18 }}
            >
              {adding ? (
                <LoaderCircle className="w-3.5 h-3.5 animate-spin" strokeWidth={2.4} />
              ) : isFriend ? (
                <Check className="w-3 h-3" strokeWidth={2.4} />
              ) : isPending ? (
                <Clock className="w-3 h-3" />
              ) : (
                <UserPlus className="w-3 h-3" />
              )}
            </button>
          ) : null}
        </div>
        {player.puuid && (
          <button
            type="button"
            onClick={openNote}
            title={note ? note : t("lastMatch.note")}
            className={`flex items-center justify-center rounded-full cursor-pointer transition-colors ${
              note
                ? "text-accent-gold/90 hover:bg-accent-gold/15"
                : "text-secondary/80 hover:text-accent-gold hover:bg-accent-gold/15"
            }`}
            style={{ width: 18, height: 18 }}
          >
            <StickyNote className="w-3 h-3" />
          </button>
        )}
        </div>
        <span
          className="text-right text-[10px] font-medium tabular-nums text-primary/55"
          style={{ width: 48 }}
        >
          {player.kills}/{player.deaths}/{player.assists}
        </span>
        <span
          className="text-right text-[9px] font-medium tabular-nums text-dim"
          style={{ width: 28 }}
        >
          {player.acs || "—"}
        </span>
        {player.rank_tier > 0 && (
          <span
            className="text-right text-[9px] font-medium opacity-80"
            style={{
              width: 52,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: rankColor,
            }}
          >
            {rankName}
          </span>
        )}
      </div>
    </div>
  );
}

export function LastMatchCard({ overlay = false }: { overlay?: boolean }) {
  const { t } = useI18n();
  const status = useGameStore((s) => s.status);
  const { match, loading, refreshing, pending, error, expanded, fetchLastMatch, setExpanded } =
    useLastMatchStore();
  const getMapSplash = useAssetsStore((s) => s.getMapSplash);
  const getAgentIcon = useAssetsStore((s) => s.getAgentIcon);
  const fetchFriends = useChatStore((s) => s.fetchFriends);
  const fetchOutgoingRequests = useChatStore((s) => s.fetchOutgoingRequests);

  const connected = status === "CONNECTED";

  useEffect(() => {
    if (connected && !pending) {
      void fetchLastMatch(false);
    }
  }, [connected, pending, fetchLastMatch]);

  if (!connected && !match) return null;

  if ((loading || pending) && !match) {
    return (
      <div className="shrink-0 rounded-lg border border-white/[0.04] bg-black/20 px-2.5 py-1.5">
        <div className="flex items-center gap-2 text-[10px] text-dim">
          <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-accent-cyan/50 border-t-transparent animate-spin" />
          {pending ? t("lastMatch.processing") : t("lastMatch.loading")}
        </div>
      </div>
    );
  }

  if (!match) {
    if (error === "error") {
      return (
        <button
          type="button"
          onClick={() => void fetchLastMatch(true)}
          className="shrink-0 rounded-lg border border-white/[0.04] bg-black/20 px-2.5 py-1.5 text-left hover:bg-white/[0.03] transition-colors"
        >
          <span className="section-title text-secondary mr-2">
            {t("lastMatch.title")}
          </span>
          <span className="text-[10px] text-secondary">{t("lastMatch.error")}</span>
        </button>
      );
    }
    return null;
  }

  const splash = getMapSplash(match.map_name);
  const meIcon = match.me.agent ? getAgentIcon(match.me.agent) : null;
  const resultKey =
    match.won === true ? "lastMatch.victory" : match.won === false ? "lastMatch.defeat" : "lastMatch.draw";
  const resultColor =
    match.won === true
      ? "text-accent-cyan/55"
      : match.won === false
        ? "text-accent-red/50"
        : "text-accent-gold/50";
  const surrendered = match.completion_state.toLowerCase() === "surrendered";
  const ago = formatAgo(match.game_start_millis, t);
  const duration = formatDuration(match.game_length_millis);
  const mode = queueLabel(match.queue_id, t);

  const handleToggle = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    void fetchFriends();
    void fetchOutgoingRequests();
    await fetchLastMatch(true);
  };

  return (
    <div
      className={`shrink-0 flex flex-col rounded-lg border overflow-hidden ${
        overlay
          ? "border-white/10 bg-card shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
          : "border-white/[0.04] bg-black/20"
      } ${pending ? "opacity-70" : ""}`}
      style={{ width: "100%", alignSelf: "stretch" }}
    >
      <button
        type="button"
        onClick={() => void handleToggle()}
        className="relative shrink-0 w-full h-[44px] text-left hover:bg-white/[0.02] transition-colors"
      >
        {splash && (
          <div
            className="absolute inset-y-0 left-0 w-14 pointer-events-none opacity-20"
            style={{
              backgroundImage: `url(${splash})`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              maskImage: "linear-gradient(to right, black 30%, transparent)",
              WebkitMaskImage: "linear-gradient(to right, black 30%, transparent)",
            }}
          />
        )}

        <div className="relative z-10 h-full flex items-center gap-2 px-2">
          {meIcon && (
            <CachedImage
              src={meIcon}
              alt={match.me.agent}
              className="w-6 h-6 rounded-full object-cover shrink-0 opacity-75"
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold tracking-wide text-primary/80 truncate">
                {match.map_name}
              </span>
              <span className="text-[9px] font-medium text-dim truncate">{mode}</span>
              {surrendered && (
                <span className="text-[9px] font-bold uppercase tracking-wider text-warning/70">
                  {t("lastMatch.surrender")}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 mt-px">
              <span className="text-[10px] font-medium tabular-nums text-primary/50">
                {match.me.kills}/{match.me.deaths}/{match.me.assists}
              </span>
              {ago && <span className="text-[9px] text-dim/80">{ago}</span>}
              {duration && <span className="text-[9px] text-dim/50">· {duration}</span>}
              {(refreshing || loading || pending) && (
                <span className="inline-block w-2 h-2 rounded-full border border-dim/60 border-t-transparent animate-spin" />
              )}
            </div>
          </div>

          <div className="shrink-0 text-right leading-none">
            {match.is_ffa ? (
              <>
                <div className={`text-[9px] font-bold uppercase tracking-wider ${resultColor}`}>
                  {match.placement ? `#${match.placement}` : t(resultKey)}
                </div>
                <div className="mt-0.5 text-[13px] font-bold tabular-nums text-primary/70">
                  {match.me.kills}
                </div>
              </>
            ) : (
              <>
                <div className={`text-[9px] font-bold uppercase tracking-[0.12em] ${resultColor}`}>
                  {t(resultKey)}
                </div>
                <div className="mt-0.5 text-[13px] font-bold tabular-nums tracking-tight text-primary/70">
                  <span>{match.ally_score}</span>
                  <span className="mx-0.5 text-dim/50 text-[11px]">–</span>
                  <span>{match.enemy_score}</span>
                </div>
              </>
            )}
          </div>

          <ChevronDown className={`w-3 h-3 shrink-0 text-dim/50 transition-transform ${expanded ? "rotate-180" : ""}`} strokeWidth={2.5} />
        </div>
      </button>

      {expanded && (
        <div
          className={`relative z-10 overflow-x-hidden overflow-y-auto px-1.5 pb-1.5 pt-1 border-t border-white/[0.03] ${
            overlay ? "max-h-[420px]" : "max-h-[220px]"
          }`}
          style={{ width: "100%" }}
        >
          {match.is_ffa ? (
            <>
              <div className="px-1 mb-1 text-[9px] font-black tracking-widest text-dim">
                {t("lastMatch.placement")}
              </div>
              <div className="space-y-0.5">
                {[match.me, ...match.enemies]
                  .sort((a, b) => b.kills - a.kills || b.score - a.score)
                  .map((p, i) => (
                    <LastMatchPlayerRow key={p.puuid} player={p} slotIndex={i + 1} showPlacement />
                  ))}
              </div>
            </>
          ) : (
            <>
              <div className="px-1 mb-1 text-[9px] font-black tracking-widest text-accent-cyan">
                {t("lastMatch.allies")}
              </div>
              <div className="w-full min-w-0 space-y-0.5 mb-2">
                {match.allies.map((p, i) => (
                  <LastMatchPlayerRow key={p.puuid} player={p} slotIndex={i + 1} />
                ))}
              </div>
              <div className="px-1 mb-1 text-[9px] font-black tracking-widest text-accent-red">
                {t("lastMatch.enemies")}
              </div>
              <div className="w-full min-w-0 space-y-0.5">
                {match.enemies.map((p, i) => (
                  <LastMatchPlayerRow key={p.puuid} player={p} slotIndex={i + 1} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Small hook above the footer during a match. The card floats over the roster. */
export function LastMatchPeek() {
  const { t } = useI18n();
  const status = useGameStore((s) => s.status);
  const match = useLastMatchStore((s) => s.match);
  const fetchLastMatch = useLastMatchStore((s) => s.fetchLastMatch);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (status === "CONNECTED" && !match) {
      void fetchLastMatch(false);
    }
  }, [status, match, fetchLastMatch]);

  if (!match) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col items-stretch">
      {open && (
        <div className="pointer-events-auto px-1 pb-1">
          <LastMatchCard overlay />
        </div>
      )}
      <div className="flex justify-center pb-1">
        <button
          type="button"
          onClick={() => {
            setOpen((v) => {
              if (!v) useLastMatchStore.getState().setExpanded(false);
              return !v;
            });
          }}
          aria-expanded={open}
          className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/10 bg-card/95 px-2 py-0.5 text-secondary shadow-sm hover:border-white/20 hover:text-primary"
        >
          <ChevronUp
            className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`}
            strokeWidth={2.5}
          />
          <span className="text-[9px] font-semibold tracking-wide">{t("lastMatch.title")}</span>
        </button>
      </div>
    </div>
  );
}
