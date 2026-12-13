import { useState, useEffect, useRef, useId, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { invokeCommand } from "../utils/ipc";
import { useChatStore } from "../stores/chatStore";
import { useGameStore } from "../stores/gameStore";
import { usePanelStore } from "../stores/panelStore";
import { useAssetsStore } from "../stores/assetsStore";
import { useAgentMasteryStore } from "../stores/agentMasteryStore";
import { useI18n, SKIN_API_LOCALES, getLocalizedRank } from "../lib/i18n";
import type { FrequentAgentPick, FrequentTeammate, FrequentTeammatesResponse } from "../lib/types";
import { resolveWeaponSkin, type SkinInfo, type WeaponSkin } from "../lib/weaponSkins";
import { WEAPON_NAMES, PARTY_COLORS, AGENT_COLORS, RANK_TIERS, AUTHOR_PUUID, AUTHOR_NAME_CLASS } from "../lib/constants";
import { CachedImage } from "./CachedImage";
import { AuthorCrown } from "./AuthorCrown";
import { EncounterCount } from "./EncounterCount";
import { OverlayUserMark } from "./OverlayUserMark";
import {
	isHiddenName,
	showTrackerUserMark,
	useOverlayUsersStore,
	useViewerIsAuthor,
} from "../stores/overlayUsersStore";
import { ChevronLeft, ChevronRight, Copy, Languages, LoaderCircle, Users, UserPlus, Check, Clock } from "lucide-react";
import { noteFor, usePlayerNotesStore } from "../stores/playerNotesStore";

const regularsCache = new Map<string, { data: FrequentTeammatesResponse; expiresAt: number }>();
let regularsCooldownUntil = 0;
let regularsScanInFlight: Promise<void> | null = null;

/** Must stay in sync with `get_frequent_teammates` in commands.rs. */
const REGULARS_LOOKBACK = 12;
const REGULARS_COOLDOWN_SECS = 20;

function getCachedRegulars(puuid: string) {
	const cached = regularsCache.get(puuid);
	return cached && cached.expiresAt > Date.now() ? cached.data : undefined;
}

function LastPlayedTooltip({ id, anchor, timestamp }: {
	id: string;
	anchor: HTMLElement;
	timestamp: number | null | undefined;
}) {
	const { t, locale } = useI18n();
	const [position, setPosition] = useState<{ left: number; right: number; top?: number; bottom?: number } | null>(null);
	useLayoutEffect(() => {
		const scrollArea = anchor.closest("[data-regulars-scroll]");
		const updatePosition = () => {
			const row = anchor.getBoundingClientRect();
			const viewport = scrollArea?.getBoundingClientRect();
			if (!viewport || row.bottom <= viewport.top || row.top >= viewport.bottom) {
				setPosition(null);
				return;
			}
			const top = Math.max(row.top, viewport.top);
			const bottom = Math.min(row.bottom, viewport.bottom);
			setPosition({
				left: Math.max(8, row.left),
				right: Math.max(8, window.innerWidth - row.right),
				...(top >= 56 || window.innerHeight - bottom < 56
					? { bottom: window.innerHeight - top + 4 }
					: { top: bottom + 4 }),
			});
		};
		updatePosition();
		scrollArea?.addEventListener("scroll", updatePosition);
		window.addEventListener("resize", updatePosition);
		return () => {
			scrollArea?.removeEventListener("scroll", updatePosition);
			window.removeEventListener("resize", updatePosition);
		};
	}, [anchor]);

	if (!position) return null;
	let text = t("player.regularsTimeUnknown");
	if (timestamp && Number.isFinite(timestamp)) {
		const minutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60_000);
		const relative = new Intl.RelativeTimeFormat(locale);
		const minutesPerDay = 24 * 60;
		if (minutes < 1) text = t("lastMatch.justNow");
		else if (minutes < 60) text = relative.format(-minutes, "minute");
		else if (minutes < minutesPerDay) text = relative.format(-Math.floor(minutes / 60), "hour");
		else text = relative.format(-Math.floor(minutes / minutesPerDay), "day");
	}

	return createPortal(
		<div className="pointer-events-none fixed z-50 flex justify-end" style={position}>
			<div id={id} role="tooltip" className="max-w-full rounded-md border border-white/15 bg-card px-2 py-1 text-right text-[10px] font-semibold leading-tight text-primary shadow-lg">
				{text}
			</div>
		</div>,
		document.body,
	);
}

// Resolve a Google-detected source language code (e.g. "ru", "ja") to a short
// human-readable name in the active UI locale (e.g. "Russian" / "Rusça").
// Falls back to the upper-cased code if Intl.DisplayNames can't resolve it.
const langDisplayName = (code: string, uiLocale: string): string => {
	if (!code || code === "auto" || code === "und") return "";
	try {
		const dn = new Intl.DisplayNames([uiLocale === "tr" ? "tr" : "en"], {
			type: "language",
		});
		return dn.of(code) || code.toUpperCase();
	} catch {
		return code.toUpperCase();
	}
};

interface EquippedExpression {
	socket_id: string;
	asset_id: string;
	kind: "spray" | "flex" | string;
}
interface PlayerSkinData {
	puuid: string;
	skins: WeaponSkin[];
	expressions?: EquippedExpression[];
}
interface BuddyInfo {
	name: string;
	icon: string;
}
interface WeaponInfo {
	displayIcon: string;
}
interface ExpressionInfo {
	name: string;
	icon: string;
	kind: "spray" | "flex";
	midRoundLocked: boolean;
}

type WheelSlot = "top" | "right" | "bottom" | "left";

const WHEEL_SLOT_ORDER: WheelSlot[] = ["top", "right", "bottom", "left"];

// Known expression-wheel socket IDs (clockwise from top). Unknown sockets fall back to API order.
const WHEEL_SOCKETS: Record<string, WheelSlot> = {
	"0814b2fe-4513-70a4-5117-a6eef18593c5": "top",
	"04af080a-4071-487b-61c0-5b9c0cfaac74": "right",
	"5863985e-43ac-b05d-cb2d-139e72970014": "bottom",
	"7cc032a6-4c8c-e34b-c58d-e8488944f442": "left",
	"d7374f95-450b-a891-7714-eac36837cd29": "top",
};

// Icon *center* sits on the cardinal axis, ~2/3 of the radius out — the
// visual middle of each X-slice, not the rim and not the hub.
const WHEEL_SLOT_CLASS: Record<WheelSlot, string> = {
	top: "left-1/2 top-[20%] -translate-x-1/2 -translate-y-1/2",
	right: "left-[80%] top-1/2 -translate-x-1/2 -translate-y-1/2",
	bottom: "left-1/2 top-[80%] -translate-x-1/2 -translate-y-1/2",
	left: "left-[20%] top-1/2 -translate-x-1/2 -translate-y-1/2",
};

function WheelIcon({ src }: { src?: string }) {
	const [ready, setReady] = useState(false);

	useEffect(() => {
		setReady(false);
	}, [src]);

	return (
		<div className="relative flex h-14 w-14 items-center justify-center">
			{!ready && (
				<div className="absolute h-8 w-8 rounded-full bg-accent-gold/10 ring-1 ring-accent-gold/15" />
			)}
			{src && (
				<CachedImage
					silent
					src={src}
					alt=""
					onLoad={() => setReady(true)}
					className="max-h-14 max-w-14 object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.75)] transition-[filter] duration-200 group-hover:drop-shadow-[0_0_14px_rgba(0,212,170,0.55)]"
				/>
			)}
		</div>
	);
}

interface PeakRankData {
	tier: number;
	rank_name: string;
	rank_color: string;
	season_id: string;
}

// Weapon categories for better organization
const WEAPON_CATEGORIES = {
	primary: [
		"9c82e19d-4575-0200-1a81-3eacf00cf872", // Vandal
		"ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a", // Phantom
		"8db0a1bf-4a50-832a-4566-faaaa6d250ca", // Warden
		"a03b24d3-4319-996d-0f8c-94bbfba1dfc7", // Operator
		"4ade7faa-4cf1-8376-95ef-39884480959b", // Guardian
		"ae3de142-4d85-2547-dd26-4e90bed35cf7", // Bulldog
		"c4883e50-4494-202c-3ec3-6b8a9284f00b", // Marshal
		"5f0aaf7a-4289-3998-d5ff-eb9a5cf7ef5c", // Outlaw
		"462080d1-4035-2937-7c09-27aa2a5c27a7", // Spectre
	],
	secondary: [
		"f7e1b454-4ad4-1063-ec0a-159e56b58941", // Stinger
		"e336c6b8-418d-9340-d77f-7a9e4cfe0702", // Sheriff
		"1baa85b4-4c70-1284-64bb-6481dfc3bb4e", // Ghost
		"29a0cfab-485b-f5d5-779a-b59f85e204a8", // Classic
		"42da8ccc-40d5-affc-beec-15aa47b42eda", // Shorty
		"44d4e95c-4157-0037-81b2-17841bf2e8e3", // Frenzy
		"410b2e0b-4ceb-1321-1727-20858f7f3477", // Bandit
	],
	other: [
		"63e6c2b6-4a8e-869c-3d4c-e38355226584", // Odin
		"55d8a0f4-4274-ca67-fe2c-06ab45efdf58", // Ares
		"ec845bf4-4f79-ddda-a3da-0db3774b2794", // Judge
		"910be174-449b-c412-ab22-d0873436b21b", // Bucky
		"2f59173c-4bed-b6c3-2191-dea9b58be9c7", // Melee
	],
};

const skinMetaCache = new Map<string, Map<string, SkinInfo>>();
const buddyMetaCache = new Map<string, Map<string, BuddyInfo>>();
const weaponIconCache = new Map<string, WeaponInfo>();
const expressionMetaCache = new Map<string, Map<string, ExpressionInfo>>();

export function PlayerPanel() {
	const { selectedPlayer, setHoveredWeapon, playerSubView, setPlayerSubView, playerSource, noteFocusToken, noteFocusPuuid } =
		usePanelStore();
	const friends = useChatStore((s) => s.friends);
	const outgoingRequests = useChatStore((s) => s.outgoingRequests);
	const sendFriendRequest = useChatStore((s) => s.sendFriendRequest);
	const [addingPuuid, setAddingPuuid] = useState<string | null>(null);
	useEffect(() => {
		if (!selectedPlayer) return;
		void useChatStore.getState().fetchFriends();
		void useChatStore.getState().fetchOutgoingRequests();
	}, [selectedPlayer?.puuid]);
	const fromFriends = playerSource === "friends";
	const { getAgentIcon } = useAssetsStore();
	const gameState = useGameStore((state) => state.gameState);
	const matchId = gameState.match_id;
	const inMatch = gameState.state === "ingame" || gameState.state === "pregame";
	const { t, locale } = useI18n();
	const overlayPuuids = useOverlayUsersStore((s) => s.puuids);
	const viewerIsAuthor = useViewerIsAuthor();
	const [skins, setSkins] = useState<WeaponSkin[]>([]);
	const [expressions, setExpressions] = useState<EquippedExpression[]>([]);
	const [skinMeta, setSkinMeta] = useState<Map<string, SkinInfo>>(new Map());
	const [buddyMeta, setBuddyMeta] = useState<Map<string, BuddyInfo>>(new Map());
	const [expressionMeta, setExpressionMeta] = useState<
		Map<string, ExpressionInfo>
	>(new Map());
	const [weaponIcons, setWeaponIcons] = useState<Map<string, WeaponInfo>>(
		new Map(),
	);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [translatedName, setTranslatedName] = useState<string | null>(null);
	const [detectedLang, setDetectedLang] = useState<string | null>(null);
	const [isTranslating, setIsTranslating] = useState(false);
	const [peakRank, setPeakRank] = useState<PeakRankData | null>(null);
	const [masteryExpanded, setMasteryExpanded] = useState(false);
	const fetchMastery = useAgentMasteryStore((s) => s.fetchMastery);
	const playerMastery = useAgentMasteryStore((s) =>
		selectedPlayer?.puuid ? s.getMastery(selectedPlayer.puuid) : null,
	);
	const fetchedRef = useRef<string | null>(null);
	const [regulars, setRegulars] = useState<FrequentTeammate[]>([]);
	const [regularsScanned, setRegularsScanned] = useState(0);
	const [regularsLoading, setRegularsLoading] = useState(false);
	const [regularsError, setRegularsError] = useState<string | null>(null);
	const [regularsCopied, setRegularsCopied] = useState<string | null>(null);
	const [cooldownLeft, setCooldownLeft] = useState(0);
	const [cooldownGen, setCooldownGen] = useState(0);
	const [regularsAgents, setRegularsAgents] = useState<FrequentAgentPick[]>([]);
	const regularsLoadedFor = useRef<string | null>(null);
	const regularsTooltipId = useId();
	const [regularsTooltip, setRegularsTooltip] = useState<{ mate: FrequentTeammate; anchor: HTMLElement } | null>(null);
	const setPlayerNote = usePlayerNotesStore((s) => s.setNote);
	const storedNote = usePlayerNotesStore((s) =>
		selectedPlayer ? noteFor(s.notes, selectedPlayer.puuid) : "",
	);
	const [noteDraft, setNoteDraft] = useState(storedNote);
	const noteDraftRef = useRef(noteDraft);
	noteDraftRef.current = noteDraft;
	const noteInputRef = useRef<HTMLInputElement>(null);

	// Reset state when player changes
	useEffect(() => {
		setSkins([]);
		setExpressions([]);
		setSkinMeta(new Map());
		setBuddyMeta(new Map());
		setExpressionMeta(new Map());
		setError(null);
		setLoading(false);
		setTranslatedName(null);
		setDetectedLang(null);
		setIsTranslating(false);
		setPeakRank(null);
		setMasteryExpanded(false);
		setRegulars([]);
		setRegularsScanned(0);
		setRegularsError(null);
		setRegularsCopied(null);
		setRegularsAgents([]);
		setNoteDraft(
			selectedPlayer
				? noteFor(usePlayerNotesStore.getState().notes, selectedPlayer.puuid)
				: "",
		);

		if (selectedPlayer?.puuid) {
			invokeCommand<PeakRankData | null>("get_peak_rank", {
				puuid: selectedPlayer.puuid,
			})
				.then(setPeakRank)
				.catch(console.error);
			void fetchMastery(selectedPlayer.puuid);
		}
	}, [selectedPlayer?.puuid, fetchMastery]);
	useEffect(() => {
		const id = selectedPlayer?.puuid ?? "";
		const load = () => {
			setNoteDraft(id ? noteFor(usePlayerNotesStore.getState().notes, id) : "");
		};
		if (usePlayerNotesStore.persist.hasHydrated()) load();
		return usePlayerNotesStore.persist.onFinishHydration(load);
	}, [selectedPlayer?.puuid]);
	useEffect(() => {
		const id = selectedPlayer?.puuid ?? "";
		const initial = id ? noteFor(usePlayerNotesStore.getState().notes, id) : "";
		return () => {
			if (!id || !usePlayerNotesStore.persist.hasHydrated()) return;
			if (noteDraftRef.current.trim() === initial.trim()) return;
			setPlayerNote(id, noteDraftRef.current);
		};
	}, [selectedPlayer?.puuid, setPlayerNote]);
	useEffect(() => {
		// Only the last-match note icon sets noteFocusPuuid. Any other open
		// clears it. The input stays mounted across players, so drop focus too.
		const el = noteInputRef.current;
		if (!noteFocusToken || !noteFocusPuuid || noteFocusPuuid !== selectedPlayer?.puuid) {
			if (el && document.activeElement === el) el.blur();
			return;
		}
		const id = window.setTimeout(() => {
			const field = noteInputRef.current;
			if (!field) return;
			if (usePanelStore.getState().noteFocusPuuid !== selectedPlayer?.puuid) return;
			field.focus();
			const end = field.value.length;
			field.setSelectionRange(end, end);
		}, 60);
		return () => window.clearTimeout(id);
	}, [noteFocusToken, noteFocusPuuid, selectedPlayer?.puuid]);
	useEffect(() => {
		if (!selectedPlayer) {
			fetchedRef.current = null;
			return;
		}
		if (fromFriends || !inMatch) {
			fetchedRef.current = null;
			setLoading(false);
			setSkins([]);
			setExpressions([]);
			setError(null);
			return;
		}
		const cacheKey = `${selectedPlayer.puuid}-${matchId}-${locale}`;
		if (fetchedRef.current === cacheKey) return;
		fetchLoadout(selectedPlayer.puuid, cacheKey);
	}, [selectedPlayer?.puuid, matchId, locale, inMatch, fromFriends]);

	// Fetch weapon icons once
	useEffect(() => {
		if (weaponIconCache.size === 0) {
			fetchWeaponIcons();
		} else {
			setWeaponIcons(new Map(weaponIconCache));
		}
	}, []);

	const fetchWeaponIcons = async () => {
		try {
			const res = await fetch("https://valorant-api.com/v1/weapons");
			if (!res.ok) return;
			const json = await res.json();
			for (const weapon of json.data || []) {
				weaponIconCache.set(weapon.uuid.toLowerCase(), {
					displayIcon: weapon.displayIcon || "",
				});
			}
			setWeaponIcons(new Map(weaponIconCache));
		} catch (err) {
			console.debug("[PlayerPanel] weapon icon fetch failed:", err);
		}
	};

	const fetchLoadout = async (puuid: string, cacheKey: string) => {
		fetchedRef.current = cacheKey;
		setLoading(true);
		setError(null);
		try {
			const data = await invokeCommand<PlayerSkinData | null>(
				"get_player_loadout",
				{ puuid },
				{ suppressErrorToast: true },
			);
			if (usePanelStore.getState().selectedPlayer?.puuid !== puuid) return;
			if (!data) {
				setError(t("player.loadoutNotFound"));
				setLoading(false);
				return;
			}

			setSkins(data.skins);
			const equippedExpressions = data.expressions || [];
			setExpressions(equippedExpressions);
			const apiLocale = SKIN_API_LOCALES[locale];

			// Skin meta cache
			if (!skinMetaCache.has(apiLocale))
				skinMetaCache.set(apiLocale, new Map());
			const localeCache = skinMetaCache.get(apiLocale)!;
			const skinIds = new Set(data.skins
				.flatMap((skin) => [skin.skin_id, skin.skin_level_id, skin.chroma_id])
				.filter((id): id is string => !!id)
				.map((id) => id.toLowerCase()));
			const uncachedIds = [...skinIds].filter((id) => !localeCache.has(id));
			if (uncachedIds.length > 0)
				await fetchSkinMeta(uncachedIds, apiLocale, localeCache);
			const meta = new Map<string, SkinInfo>();
			for (const id of skinIds) {
				const info = localeCache.get(id);
				if (info) meta.set(id, info);
			}
			setSkinMeta(meta);

			// Buddy meta cache
			if (!buddyMetaCache.has(apiLocale))
				buddyMetaCache.set(apiLocale, new Map());
			const buddyCache = buddyMetaCache.get(apiLocale)!;
			const buddyIds = data.skins
				.map((s) => s.buddy_id?.toLowerCase())
				.filter((id): id is string => !!id && !buddyCache.has(id));
			if (buddyIds.length > 0)
				await fetchBuddyMeta(buddyIds, apiLocale, buddyCache);
			const bMeta = new Map<string, BuddyInfo>();
			data.skins.forEach((s) => {
				if (s.buddy_id) {
					const buddyId = s.buddy_id.toLowerCase();
					const b = buddyCache.get(buddyId);
					if (b) bMeta.set(buddyId, b);
				}
			});
			setBuddyMeta(bMeta);

			if (!expressionMetaCache.has(apiLocale))
				expressionMetaCache.set(apiLocale, new Map());
			const exprCache = expressionMetaCache.get(apiLocale)!;
			const exprIds = equippedExpressions
				.map((e) => e.asset_id.toLowerCase())
				.filter((id) => !exprCache.has(id));
			if (exprIds.length > 0)
				await fetchExpressionMeta(exprIds, apiLocale, exprCache);
			const eMeta = new Map<string, ExpressionInfo>();
			equippedExpressions.forEach((e) => {
				const id = e.asset_id.toLowerCase();
				const info = exprCache.get(id);
				if (info) eMeta.set(id, info);
			});
			setExpressionMeta(eMeta);
		} catch {
			setError(t("player.connectionError"));
		} finally {
			setLoading(false);
		}
	};

	const fetchSkinMeta = async (
		skinIds: string[],
		apiLocale: string,
		cache: Map<string, SkinInfo>,
	) => {
		try {
			const res = await fetch(
				`https://valorant-api.com/v1/weapons/skins?language=${apiLocale}`,
			);
			if (!res.ok) return;
			const json = await res.json();
			const wanted = new Set(skinIds);
			for (const skin of json.data || []) {
				const skinId = skin.uuid?.toLowerCase();
				if (!skinId) continue;
				const relatedIds = [
					skin.uuid,
					...(skin.chromas || []).map((chroma: { uuid?: string }) => chroma.uuid),
					...(skin.levels || []).map((level: { uuid?: string }) => level.uuid),
				]
					.map((id) => String(id || "").toLowerCase())
					.filter(Boolean);
				if (!relatedIds.some((id) => wanted.has(id))) continue;

				const fallbackIcon =
					skin.displayIcon ||
					skin.chromas?.[0]?.displayIcon ||
					skin.chromas?.[0]?.fullRender ||
					skin.levels?.[0]?.displayIcon ||
					"";

				cache.set(skinId, {
					skinId,
					name: skin.displayName || "Unknown",
					icon: fallbackIcon,
				});
				for (const chroma of skin.chromas || []) {
					if (!chroma.uuid) continue;
					cache.set(chroma.uuid.toLowerCase(), {
						skinId,
						name: chroma.displayName || skin.displayName || "Unknown",
						icon:
							chroma.displayIcon ||
							chroma.fullRender ||
							fallbackIcon,
					});
				}
				for (const [index, level] of (skin.levels || []).entries()) {
					if (!level.uuid) continue;
					cache.set(level.uuid.toLowerCase(), {
						skinId,
						name: skin.displayName || "Unknown",
						icon: level.displayIcon || fallbackIcon,
						upgradeLevel: skin.levels.length > 1
							? { current: index + 1, total: skin.levels.length }
							: undefined,
					});
				}
			}
		} catch (err) {
			console.debug("[PlayerPanel] skin meta fetch failed:", err);
		}
	};

	const fetchBuddyMeta = async (
		buddyIds: string[],
		apiLocale: string,
		cache: Map<string, BuddyInfo>,
	) => {
		try {
			const res = await fetch(
				`https://valorant-api.com/v1/buddies?language=${apiLocale}`,
			);
			if (!res.ok) return;
			const json = await res.json();
			const wanted = new Set(buddyIds.map((id) => id.toLowerCase()));
			for (const buddy of json.data || []) {
				const buddyUuid = String(buddy.uuid || "").toLowerCase();
				if (wanted.has(buddyUuid)) {
					cache.set(buddyUuid, {
						name: buddy.displayName || "Unknown",
						icon: buddy.displayIcon || "",
					});
				}
				for (const level of buddy.levels || []) {
					const levelUuid = String(level.uuid || "").toLowerCase();
					if (wanted.has(levelUuid)) {
						cache.set(levelUuid, {
							name: buddy.displayName || "Unknown",
							icon: level.displayIcon || buddy.displayIcon || "",
						});
					}
				}
			}
		} catch (err) {
			console.debug("[PlayerPanel] buddy meta fetch failed:", err);
		}
	};

	const fetchExpressionMeta = async (
		assetIds: string[],
		apiLocale: string,
		cache: Map<string, ExpressionInfo>,
	) => {
		const wanted = new Set(assetIds.map((id) => id.toLowerCase()));
		try {
			const [sprayRes, flexRes] = await Promise.all([
				fetch(`https://valorant-api.com/v1/sprays?language=${apiLocale}`),
				fetch(`https://valorant-api.com/v1/flex?language=${apiLocale}`),
			]);

			if (sprayRes.ok) {
				const json = await sprayRes.json();
				for (const spray of json.data || []) {
					const sprayId = String(spray.uuid || "").toLowerCase();
					const info: ExpressionInfo = {
						name: spray.displayName || "Spray",
						icon:
							spray.fullTransparentIcon ||
							spray.fullIcon ||
							spray.displayIcon ||
							"",
						kind: "spray",
						midRoundLocked:
							spray.category === "EAresSprayCategory::Contextual",
					};
					if (wanted.has(sprayId)) cache.set(sprayId, info);
					for (const level of spray.levels || []) {
						const levelId = String(level.uuid || "").toLowerCase();
						if (wanted.has(levelId)) {
							cache.set(levelId, {
								...info,
								icon:
									level.displayIcon ||
									info.icon,
							});
						}
					}
				}
			}

			if (flexRes.ok) {
				const json = await flexRes.json();
				for (const flex of json.data || []) {
					const flexId = String(flex.uuid || "").toLowerCase();
					if (!wanted.has(flexId)) continue;
					cache.set(flexId, {
						name: flex.displayName || "Flex",
						icon: flex.displayIcon || "",
						kind: "flex",
						midRoundLocked: false,
					});
				}
			}
		} catch (err) {
			console.debug("[PlayerPanel] expression meta fetch failed:", err);
		}
	};

	/** True once a successful translate finished (empty string = no useful change). */
	const translateDone =
		translatedName !== null && translatedName !== "Hata";

	/** Translate a single name/tag fragment via Rust. */
	const translateFragment = async (
		text: string,
		targetLang: string,
	): Promise<{ text: string; src: string } | null> => {
		const trimmed = text.trim();
		if (!trimmed) return null;

		const result = await invokeCommand<{
			text: string;
			source_lang: string;
		}>("translate_text", { text: trimmed, targetLang }, {
			suppressErrorToast: true,
		});

		if (!result?.text) {
			// invokeCommand rethrows on Err; null should not happen for Ok.
			throw new Error("Translation returned empty");
		}

		const translatedText = result.text.trim();
		if (!translatedText) throw new Error("Translation returned empty");
		if (translatedText.toLowerCase() === trimmed.toLowerCase()) {
			return null; // no useful translation (already target language / same text)
		}
		return { text: translatedText, src: result.source_lang || "" };
	};

	const handleTranslate = async (e: React.MouseEvent) => {
		e.stopPropagation();
		// Allow retry after error; block only after a successful attempt.
		if (!selectedPlayer || isTranslating || translateDone) return;

		setIsTranslating(true);
		setTranslatedName(null);
		setDetectedLang(null);
		try {
			const full = selectedPlayer.name;
			const hashIdx = full.indexOf("#");
			const namePart = hashIdx >= 0 ? full.slice(0, hashIdx) : full;
			const tagPart = hashIdx >= 0 ? full.slice(hashIdx + 1) : "";
			const targetLang = locale === "tr" ? "tr" : "en";

			// Translate name and tag independently so one can succeed without the other.
			const [nameSettled, tagSettled] = await Promise.allSettled([
				translateFragment(namePart, targetLang),
				tagPart ? translateFragment(tagPart, targetLang) : Promise.resolve(null),
			]);
			const nameResult =
				nameSettled.status === "fulfilled" ? nameSettled.value : null;
			const tagResult =
				tagSettled.status === "fulfilled" ? tagSettled.value : null;
			const nameFailed = nameSettled.status === "rejected";
			const tagFailed = Boolean(tagPart) && tagSettled.status === "rejected";
			if (nameFailed && (tagFailed || !tagPart)) {
				throw new Error("Translation failed");
			}

			// Build display: only include parts that actually changed.
			// - only name  → "Name"
			// - only tag   → "#Tag"
			// - both       → "Name#Tag"
			// - neither    → "" (render nothing, not "-")
			let display = "";
			if (nameResult && tagResult) {
				display = `${nameResult.text}#${tagResult.text}`;
			} else if (nameResult) {
				display = nameResult.text;
			} else if (tagResult) {
				display = `#${tagResult.text}`;
			}

			setTranslatedName(display);

			const srcCode = nameResult?.src || tagResult?.src || "";
			setDetectedLang(
				display && srcCode && srcCode !== targetLang ? srcCode : null,
			);
		} catch (err) {
			console.error("Google Translation failed:", err);
			setTranslatedName("Hata");
			setDetectedLang(null);
		} finally {
			setIsTranslating(false);
		}
	};

	const copyName = () => {
		if (selectedPlayer) {
			navigator.clipboard.writeText(selectedPlayer.name);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		}
	};

	const syncCooldown = () => {
		const left = Math.max(0, Math.ceil((regularsCooldownUntil - Date.now()) / 1000));
		setCooldownLeft(left);
		return left;
	};

	const startCooldown = (secs: number) => {
		const wait = Math.max(1, secs);
		regularsCooldownUntil = Date.now() + wait * 1000;
		setCooldownGen((g) => g + 1);
		syncCooldown();
	};

	useEffect(() => {
		syncCooldown();
		if (regularsCooldownUntil <= Date.now()) return;
		const timer = setInterval(syncCooldown, 250);
		return () => clearInterval(timer);
	}, [playerSubView, selectedPlayer?.puuid, regularsLoading, cooldownGen]);

	useEffect(() => {
		regularsLoadedFor.current = null;
		setRegularsTooltip(null);
	}, [playerSubView, selectedPlayer?.puuid]);

	const applyCachedRegulars = (data: FrequentTeammatesResponse, puuid: string) => {
		regularsLoadedFor.current = puuid;
		setRegularsError(null);
		setRegulars(data.teammates || []);
		setRegularsAgents((data.top_agents || []).slice(0, 3));
		setRegularsScanned(data.matches_scanned || 0);
	};

	const stillThisPlayer = (puuid: string) =>
		usePanelStore.getState().selectedPlayer?.puuid === puuid;

	const showRegularsError = (puuid: string) => {
		if (!stillThisPlayer(puuid)) return;
		regularsLoadedFor.current = puuid;
		setRegularsError(t("player.regularsError"));
		setRegulars([]);
		setRegularsAgents([]);
	};

	const applyRegularsResult = (data: FrequentTeammatesResponse, puuid: string) => {
		if (data.status === "rate_limited") {
			startCooldown(data.retry_after_secs || REGULARS_COOLDOWN_SECS);
			const { playerSubView, playerSource } = usePanelStore.getState();
			if (stillThisPlayer(puuid) && playerSubView === "regulars" && playerSource !== "friends") {
				setPlayerSubView("skins");
			}
			return;
		}
		if (data.status === "error") {
			if (!data.from_cache) {
				startCooldown(data.retry_after_secs || REGULARS_COOLDOWN_SECS);
			}
			showRegularsError(puuid);
			return;
		}
		if (!data.from_cache) {
			startCooldown(data.retry_after_secs || REGULARS_COOLDOWN_SECS);
		}
		if (data.cache_for_ms) {
			regularsCache.set(puuid, { data, expiresAt: Date.now() + data.cache_for_ms });
		}
		if (!stillThisPlayer(puuid)) return;
		applyCachedRegulars(data, puuid);
	};

	const fetchRegulars = async (puuid: string) => {
		setRegularsLoading(true);
		setRegularsError(null);
		try {
			const data = await invokeCommand<FrequentTeammatesResponse>(
				"get_frequent_teammates",
				{ puuid },
				{ suppressErrorToast: true },
			);
			if (!data) {
				startCooldown(REGULARS_COOLDOWN_SECS);
				showRegularsError(puuid);
				return;
			}
			applyRegularsResult(data, puuid);
		} catch {
			startCooldown(REGULARS_COOLDOWN_SECS);
			showRegularsError(puuid);
		} finally {
			regularsScanInFlight = null;
			setRegularsLoading(false);
		}
	};

	useEffect(() => {
		if (playerSubView !== "regulars" || !selectedPlayer?.puuid) return;
		const puuid = selectedPlayer.puuid;
		if (regularsLoadedFor.current === puuid) return;
		const cached = getCachedRegulars(puuid);
		if (cached) {
			applyCachedRegulars(cached, puuid);
			return;
		}
		if (regularsLoading) return;
		if (regularsScanInFlight) {
			let active = true;
			void regularsScanInFlight.then(() => {
				if (active) setCooldownGen((generation) => generation + 1);
			});
			return () => { active = false; };
		}
		if (regularsCooldownUntil > Date.now()) {
			if (!fromFriends) setPlayerSubView("skins");
			syncCooldown();
			return;
		}
		regularsScanInFlight = fetchRegulars(puuid);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [playerSubView, selectedPlayer?.puuid, cooldownLeft === 0, cooldownGen, regularsLoading]);

	const openRegulars = () => {
		if (!selectedPlayer) return;
		if (!getCachedRegulars(selectedPlayer.puuid) && (cooldownLeft > 0 || regularsLoading)) return;
		setHoveredWeapon(null);
		setPlayerSubView("regulars");
	};

	const copyRegular = (name: string) => {
		if (!name) return;
		navigator.clipboard.writeText(name);
		setRegularsCopied(name);
		setTimeout(() => setRegularsCopied((cur) => (cur === name ? null : cur)), 1500);
	};

	const copyAllRegulars = () => {
		const names = regulars.map((r) => r.name).filter(Boolean);
		if (names.length === 0) return;
		navigator.clipboard.writeText(names.join("\n"));
		setRegularsCopied("__all__");
		setTimeout(() => setRegularsCopied((cur) => (cur === "__all__" ? null : cur)), 1500);
	};

	const renderRegularsView = () => {
		const namedCount = regulars.filter((r) => r.name).length;
		return (
			<div className="p-2 space-y-2">
				{regularsTooltip && (
					<LastPlayedTooltip
						id={regularsTooltipId}
						anchor={regularsTooltip.anchor}
						timestamp={regularsTooltip.mate.last_played_at_ms}
					/>
				)}
				{!fromFriends && (
					<button
						type="button"
						onClick={() => setPlayerSubView("skins")}
						className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-dim hover:bg-card/60 hover:text-primary transition-colors"
					>
						<ChevronLeft className="h-3 w-3 shrink-0" />
						<span className="text-[10px] font-semibold uppercase tracking-wider">
							{t("player.regularsBack")}
						</span>
					</button>
				)}

				{fromFriends && renderAgentMastery()}

				{regularsLoading && (
					<div className="flex items-center justify-center py-8">
						<div className="w-5 h-5 border-2 border-accent-cyan border-t-transparent rounded-full animate-spin" />
					</div>
				)}

				{!regularsLoading && regularsError && (
					<div className="px-1.5 py-6 text-center text-[10px] text-error">{regularsError}</div>
				)}

				{!regularsLoading && !regularsError && regulars.length === 0 && regularsScanned === 0 && cooldownLeft > 0 && (
					<div className="px-1.5 py-6 text-center text-[10px] text-dim">
						{t("player.regularsCooldown", { s: cooldownLeft })}
					</div>
				)}

				{!regularsLoading && !regularsError && (regulars.length > 0 || regularsScanned > 0) && (
					<>
						<div className="flex items-center justify-between px-1">
							<span className="section-title text-accent-cyan/80">
								{t("player.regularsScanned", { n: regularsScanned || REGULARS_LOOKBACK })}
							</span>
							{namedCount > 1 && (
								<button
									type="button"
									onClick={copyAllRegulars}
									className="text-[9px] font-semibold uppercase tracking-wide text-dim hover:text-accent-cyan transition-colors"
								>
									{regularsCopied === "__all__" ? t("player.copied") : t("player.regularsCopyAll")}
								</button>
							)}
						</div>

						{regularsAgents.length > 0 && (
							<div className="rounded-md bg-card/40 px-1.5 py-1.5">
								<div className="mb-1 px-0.5 text-[9px] font-bold uppercase tracking-wider text-secondary">
									{t("player.regularsAgents")}
								</div>
								<div className="flex items-center gap-1.5">
									{regularsAgents.slice(0, 3).map((pick) => {
										const icon = getAgentIcon(pick.agent);
										const color = AGENT_COLORS[pick.agent.toLowerCase()] || "#768079";
										const label =
											pick.agent.charAt(0).toUpperCase() + pick.agent.slice(1);
										return (
											<div
												key={pick.agent}
												className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-black/25 px-1 py-1"
												title={`${label} · ${t("player.regularsGames", { n: pick.games })}`}
											>
												{icon ? (
													<CachedImage
														src={icon}
														alt={label}
														silent
														className="h-6 w-6 shrink-0 rounded-full object-cover"
														style={{ border: `1.5px solid ${color}80` }}
													/>
												) : (
													<div className="h-6 w-6 shrink-0 rounded-full bg-card" />
												)}
												<div className="min-w-0">
													<div className="truncate text-[9px] font-semibold text-primary">
														{label}
													</div>
													<div className="text-[9px] text-dim">
														{t("player.regularsGames", { n: pick.games })}
													</div>
												</div>
											</div>
										);
									})}
								</div>
							</div>
						)}

						{regulars.length === 0 ? (
							<div className="px-1.5 py-6 text-center text-[10px] text-dim">
								{t("player.regularsEmpty", { n: regularsScanned || REGULARS_LOOKBACK })}
							</div>
						) : (
							<div className="space-y-0.5">
								{regulars.map((mate) => {
									const label = mate.name || t("player.regularsHidden");
									const canCopy = !!mate.name;
									const isCopied = regularsCopied === mate.name;
									const mateIsAuthor = mate.puuid.toLowerCase() === AUTHOR_PUUID;
									const mateIsOverlayUser = showTrackerUserMark(
										overlayPuuids,
										viewerIsAuthor,
										mate.puuid,
										isHiddenName(mate.name),
									);
									return (
										<button
											key={mate.puuid}
											type="button"
											aria-disabled={!canCopy}
											aria-describedby={regularsTooltip?.mate.puuid === mate.puuid ? regularsTooltipId : undefined}
											onClick={() => copyRegular(mate.name)}
											onPointerEnter={(event) => {
												if (event.pointerType !== "touch") setRegularsTooltip({ mate, anchor: event.currentTarget });
											}}
											onPointerLeave={() => setRegularsTooltip(null)}
											onFocus={(event) => setRegularsTooltip({ mate, anchor: event.currentTarget })}
											onBlur={() => setRegularsTooltip(null)}
											className={`relative overflow-hidden flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${
												canCopy
													? "hover:bg-card/60 cursor-pointer"
													: "opacity-50 cursor-default"
											}`}
										>
											{mate.party_group != null && (
                                                <span className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full" style={{ backgroundColor: PARTY_COLORS[(mate.party_group - 1) % PARTY_COLORS.length] }} />
                                            )}
											{(mate.top_agents || []).slice(0, 3).map((pick) => {
												const icon = getAgentIcon(pick.agent);
												const agentLabel =
													pick.agent.charAt(0).toUpperCase() + pick.agent.slice(1);
												return icon ? (
													<CachedImage
														key={pick.agent}
														src={icon}
														alt={agentLabel}
														silent
														className="h-5 w-5 shrink-0 rounded-full object-cover"
														title={`${agentLabel} · ${t("player.regularsGames", { n: pick.games })}`}
													/>
												) : null;
											})}
											<div className="min-w-0 flex-1">
												<div
													className={`flex min-w-0 items-center gap-1 truncate text-[11px] ${
														mateIsAuthor
															? AUTHOR_NAME_CLASS
															: "font-semibold text-primary"
													}`}
												>
													<span className="truncate">{label}</span>
													{mateIsAuthor && (
														<AuthorCrown
															className="w-2.5 h-2.5 text-accent-gold"
															title={t("player.authorHint")}
														/>
													)}
													{mateIsOverlayUser && (
														<OverlayUserMark title={t("player.overlayUserHint")} />
													)}
												</div>
												<div className="text-[9px] uppercase tracking-wide text-dim">
													{isCopied
														? t("player.copied")
														: t("player.regularsGames", { n: mate.games_together })}
												</div>
											</div>
											{canCopy && (
												<Copy className="h-3 w-3 shrink-0 text-dim" />
											)}
										</button>
									);
								})}
							</div>
						)}
					</>
				)}
			</div>
		);
	};

	const renderAgentMastery = () => {
		if (!playerMastery || playerMastery.length === 0) return null;
		const visible = masteryExpanded ? playerMastery : playerMastery.slice(0, 3);
		const extra = playerMastery.length - 3;
		return (
			<div className="rounded-md bg-card/40 px-1.5 py-1.5">
				<div className="mb-1 flex items-center justify-between px-0.5">
					<span className="text-[9px] font-bold uppercase tracking-wider text-secondary">
						{t("player.agentMastery")}
					</span>
					{extra > 0 && (
						<button
							type="button"
							onClick={() => setMasteryExpanded((v) => !v)}
							className="text-[9px] font-semibold uppercase tracking-wide text-dim hover:text-accent-cyan transition-colors cursor-pointer"
						>
							{masteryExpanded
								? t("player.agentMasteryLess")
								: t("player.agentMasteryMore", { n: extra })}
						</button>
					)}
				</div>
				<div className="grid grid-cols-3 gap-1.5">
					{visible.map((entry) => {
						const icon = getAgentIcon(entry.agent);
						const color = AGENT_COLORS[entry.agent.toLowerCase()] || "#768079";
						const label =
							entry.agent.charAt(0).toUpperCase() + entry.agent.slice(1);
						const primaryLevel = entry.long_level > 0 ? entry.long_level : entry.short_level;
						const tooltip =
							entry.long_level > 0 && entry.short_level > 0
								? t("player.agentLevelWithAct", {
										agent: label,
										long: entry.long_level,
										short: entry.short_level,
									})
								: entry.long_level > 0
									? t("player.agentLevelTooltip", {
											agent: label,
											level: entry.long_level,
										})
									: t("player.agentLevelActOnly", {
											agent: label,
											short: entry.short_level,
										});
						const levelClass =
							primaryLevel >= 20
								? "text-accent-gold"
								: primaryLevel >= 10
									? "text-accent-cyan"
									: "text-dim";
						return (
							<div
								key={entry.agent}
								className="flex min-w-0 items-center gap-1.5 rounded-md bg-black/25 px-1 py-1"
								title={tooltip}
							>
								{icon ? (
									<CachedImage
										src={icon}
										alt={label}
										silent
										className="h-6 w-6 shrink-0 rounded-full object-cover"
										style={{ border: `1.5px solid ${color}80` }}
									/>
								) : (
									<div className="h-6 w-6 shrink-0 rounded-full bg-card" />
								)}
								<div className="min-w-0">
									<div className="truncate text-[9px] font-semibold text-primary">
										{label}
									</div>
									<div className={`text-[9px] font-bold tabular-nums ${levelClass}`}>
										{t("player.agentLevelShort", { n: primaryLevel })}
									</div>
								</div>
							</div>
						);
					})}
				</div>
			</div>
		);
	};

	const renderRegularsEntry = () => {
		const cached = !!(selectedPlayer && getCachedRegulars(selectedPlayer.puuid));
		const coolingDown = cooldownLeft > 0 && !cached;
		const busy = regularsLoading && !cached;
		const blocked = coolingDown || busy;
		return (
			<button
				type="button"
				onClick={openRegulars}
				disabled={blocked}
				title={
					coolingDown
						? t("player.regularsCooldown", { s: cooldownLeft })
						: t("player.regularsHint")
				}
				className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${
					blocked
						? "opacity-50 cursor-not-allowed"
						: "hover:bg-card/60 cursor-pointer"
				}`}
			>
				<Users className="h-3.5 w-3.5 shrink-0 text-accent-cyan/80" />
				<div className="min-w-0 flex-1">
					<div className="text-[10px] font-semibold text-primary">{t("player.regulars")}</div>
					<div className="text-[9px] text-dim truncate">
						{coolingDown
							? t("player.regularsCooldown", { s: cooldownLeft })
							: t("player.regularsHint")}
					</div>
				</div>
				{busy ? (
					<div className="h-3 w-3 shrink-0 rounded-full border-2 border-accent-cyan border-t-transparent animate-spin" />
				) : coolingDown ? (
					<span className="shrink-0 text-[10px] font-bold tabular-nums text-warning">
						{cooldownLeft}s
					</span>
				) : (
					<ChevronRight className="h-3 w-3 shrink-0 text-dim" />
				)}
			</button>
		);
	};

	if (!selectedPlayer) return null;

	const hash = selectedPlayer.name.lastIndexOf("#");
	const gameName = hash > 0 ? selectedPlayer.name.slice(0, hash).trim() : "";
	const gameTag = hash > 0 ? selectedPlayer.name.slice(hash + 1).trim() : "";
	const isFriend = friends.some((f) => f.puuid === selectedPlayer.puuid);
	const isPending = outgoingRequests.some((r) => r.puuid === selectedPlayer.puuid);
	const adding = addingPuuid === selectedPlayer.puuid;
	const friendLabel = t(isFriend ? "lastMatch.alreadyFriend" : isPending ? "lastMatch.alreadyPending" : "lastMatch.addFriend");
	const addFriend = async () => {
		if (!gameName || !gameTag || isFriend || isPending || addingPuuid) return;
		setAddingPuuid(selectedPlayer.puuid);
		try { await sendFriendRequest(gameName, gameTag, selectedPlayer.puuid); }
		finally { setAddingPuuid(null); }
	};
	const agentIcon = selectedPlayer.agent
		? getAgentIcon(selectedPlayer.agent)
		: null;
	const agentColor =
		AGENT_COLORS[selectedPlayer.agent?.toLowerCase()] || "#768079";
	const selectedMastery = selectedPlayer.agent
		? playerMastery?.find(
				(e) => e.agent.toLowerCase() === selectedPlayer.agent.toLowerCase(),
			)
		: undefined;
	const selectedAgentLong =
		selectedPlayer.agent_long_level || selectedMastery?.long_level || 0;
	const selectedAgentAct =
		selectedPlayer.agent_level || selectedMastery?.short_level || 0;
	const selectedAgentBadge =
		selectedAgentLong > 0 ? selectedAgentLong : selectedAgentAct;
	const selectedAgentLabel = selectedPlayer.agent
		? selectedPlayer.agent.charAt(0).toUpperCase() + selectedPlayer.agent.slice(1)
		: "";
	const selectedAgentTitle = selectedAgentLabel
		? selectedAgentLong > 0 && selectedAgentAct > 0
			? t("player.agentLevelWithAct", {
					agent: selectedAgentLabel,
					long: selectedAgentLong,
					short: selectedAgentAct,
				})
			: selectedAgentLong > 0
				? t("player.agentLevelTooltip", {
						agent: selectedAgentLabel,
						level: selectedAgentLong,
					})
				: selectedAgentAct > 0
					? t("player.agentLevelActOnly", {
							agent: selectedAgentLabel,
							short: selectedAgentAct,
						})
					: selectedAgentLabel
		: undefined;

	const [, rankColor] = RANK_TIERS[selectedPlayer.rank_tier] || ["", "#768079"];
	const rankName = getLocalizedRank(selectedPlayer.rank_tier, locale);

	const cardBannerUrl = selectedPlayer.player_card_id
		? `https://media.valorant-api.com/playercards/${selectedPlayer.player_card_id}/wideart.png`
		: null;
	const isAuthor = selectedPlayer.puuid.toLowerCase() === AUTHOR_PUUID;
	const isOverlayUser = showTrackerUserMark(
		overlayPuuids,
		viewerIsAuthor,
		selectedPlayer.puuid,
		isHiddenName(selectedPlayer.name, selectedPlayer.name_from_history),
	);

	// Group skins by category - lowercase keys for case-insensitive matching
	const skinsByWeaponId = new Map(
		skins.map((s) => [s.weapon_id.toLowerCase(), s]),
	);

	const handleExpressionHover = (expr: EquippedExpression | null) => {
		if (!expr) {
			setHoveredWeapon(null);
			return;
		}
		const info = expressionMeta.get(expr.asset_id.toLowerCase());
		const kind = info?.kind || (expr.kind === "flex" ? "flex" : "spray");
		setHoveredWeapon({
			name: info?.name || (kind === "flex" ? t("weapons.flex") : t("weapons.spray")),
			icon: info?.icon || "",
			weaponType: kind === "flex" ? t("weapons.flex") : t("weapons.spray"),
			note: info?.midRoundLocked ? t("player.midRoundLocked") : undefined,
		});
	};

	const assignWheelSlots = (
		items: EquippedExpression[],
	): Partial<Record<WheelSlot, EquippedExpression>> => {
		const assigned: Partial<Record<WheelSlot, EquippedExpression>> = {};
		const leftovers: EquippedExpression[] = [];
		for (const item of items) {
			const slot = WHEEL_SOCKETS[item.socket_id.toLowerCase()];
			if (slot && !assigned[slot]) assigned[slot] = item;
			else leftovers.push(item);
		}
		for (const item of leftovers) {
			const free = WHEEL_SLOT_ORDER.find((s) => !assigned[s]);
			if (!free) break;
			assigned[free] = item;
		}
		return assigned;
	};

	const renderWeaponCard = (weaponId: string, isPrimary = false) => {
		const skin = skinsByWeaponId.get(weaponId.toLowerCase());
		// Don't return null here - we want to render the weapon even if no skin data

		const meta = skin ? resolveWeaponSkin(skin, skinMeta) : undefined;
		const weaponName = WEAPON_NAMES[weaponId.toLowerCase()] || "?";

		const icon = meta?.icon || weaponIcons.get(weaponId.toLowerCase())?.displayIcon || "";
		const buddy = skin?.buddy_id ? buddyMeta.get(skin.buddy_id.toLowerCase()) : undefined;
		const showWeaponDetails = () => setHoveredWeapon({
			name: meta?.name || weaponName,
			icon,
			weaponType: weaponName,
			buddy,
			upgradeLevel: meta?.upgradeLevel,
		});

		if (isPrimary) {
			// Large card for primary weapons (Vandal, Phantom, Operator)
			return (
				<div
					key={weaponId}
					className="group relative bg-linear-to-br from-card/80 to-card/40 rounded-lg p-2 cursor-pointer border border-border/20 hover:border-accent-cyan/40 transition-all duration-200 hover:scale-[1.02]"
					onMouseEnter={showWeaponDetails}
				>
					{/* Weapon type badge */}
					<div className="absolute top-1.5 left-2 z-10">
						<span className="section-title text-accent-cyan/70">
							{weaponName}
						</span>
					</div>

					{/* Buddy indicator */}
					{buddy && (
						<div className="absolute top-1.5 right-2 z-10">
							<div className="w-2 h-2 rounded-full bg-accent-gold/80 shadow-[0_0_6px_rgba(236,178,46,0.6)]" />
						</div>
					)}

					{/* Weapon image */}
					<div className="h-14 flex items-center justify-center mt-3">
						{icon && (
							<CachedImage
								src={icon}
								alt=""
								className={`max-w-full max-h-full object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.5)] transition-all ${skin ? "group-hover:drop-shadow-[0_4px_12px_rgba(0,212,170,0.3)]" : "opacity-80"}`}
							/>
						)}
					</div>

					{/* Skin name */}
					<div className="mt-1.5 text-center">
						<div className="text-[9px] text-primary/90 font-medium truncate px-1">
							{meta?.name || "Standard"}
						</div>
					</div>
				</div>
			);
		}

		// Compact card for secondary/other weapons
		return (
			<div
				key={weaponId}
				className="group flex items-center gap-2 p-1.5 rounded-md cursor-pointer hover:bg-card/60 transition-all"
				onMouseEnter={showWeaponDetails}
			>
				<div className="w-12 h-7 flex items-center justify-center shrink-0">
					{icon && (
						<CachedImage
							src={icon}
							alt=""
							className={`max-w-full max-h-full object-contain transition-opacity ${skin ? "opacity-80 group-hover:opacity-100" : "opacity-60"}`}
						/>
					)}
				</div>
				<div className="flex-1 min-w-0">
					<div className="text-[9px] text-dim uppercase tracking-wide">
						{weaponName}
					</div>
					<div className="text-[9px] text-primary/80 truncate">
						{meta?.name || "Standard"}
					</div>
				</div>
				{buddy && (
					<div className="w-1.5 h-1.5 rounded-full bg-accent-gold/60 shrink-0" />
				)}
			</div>
		);
	};

	const renderExpressionWheel = () => {
		if (expressions.length === 0) return null;
		const slotted = assignWheelSlots(expressions);

		return (
			<section>
				<div className="flex items-center gap-1.5 mb-1.5 px-1">
					<div className="w-1 h-3 bg-accent-gold/80 rounded-full" />
					<span className="section-title text-accent-gold/80">
						{t("player.expressions")}
					</span>
				</div>

				<div className="relative mx-auto h-52 w-52">
					<div className="pointer-events-none absolute -inset-3 rounded-full bg-[radial-gradient(circle,rgba(0,212,170,0.14)_0%,rgba(236,178,46,0.06)_42%,transparent_70%)] blur-md" />

					<svg
						className="pointer-events-none absolute inset-0"
						viewBox="0 0 100 100"
						aria-hidden
					>
						<defs>
							<radialGradient id="exprWheelFill" cx="50%" cy="42%" r="58%">
								<stop offset="0%" stopColor="rgba(0,212,170,0.16)" />
								<stop offset="55%" stopColor="rgba(236,178,46,0.05)" />
								<stop offset="100%" stopColor="rgba(13,17,23,0.35)" />
							</radialGradient>
							<linearGradient id="exprWheelRing" x1="0" y1="0" x2="1" y2="1">
								<stop offset="0%" stopColor="rgba(0,212,170,0.75)" />
								<stop offset="50%" stopColor="rgba(236,178,46,0.55)" />
								<stop offset="100%" stopColor="rgba(0,212,170,0.7)" />
							</linearGradient>
							<linearGradient id="exprWheelX" x1="0" y1="0" x2="1" y2="1">
								<stop offset="0%" stopColor="rgba(236,178,46,0.08)" />
								<stop offset="50%" stopColor="rgba(236,178,46,0.45)" />
								<stop offset="100%" stopColor="rgba(0,212,170,0.12)" />
							</linearGradient>
						</defs>
						<circle cx="50" cy="50" r="47.5" fill="url(#exprWheelFill)" />
						<circle
							cx="50"
							cy="50"
							r="47.5"
							fill="none"
							stroke="url(#exprWheelRing)"
							strokeWidth="0.85"
						/>
						<circle
							cx="50"
							cy="50"
							r="45.6"
							fill="none"
							stroke="rgba(255,255,255,0.08)"
							strokeWidth="0.35"
						/>
						<line
							x1="16.5"
							y1="16.5"
							x2="83.5"
							y2="83.5"
							stroke="url(#exprWheelX)"
							strokeWidth="0.55"
						/>
						<line
							x1="83.5"
							y1="16.5"
							x2="16.5"
							y2="83.5"
							stroke="url(#exprWheelX)"
							strokeWidth="0.55"
						/>
						<circle
							cx="50"
							cy="50"
							r="10.5"
							fill="#0d1117"
							stroke="rgba(0,212,170,0.35)"
							strokeWidth="0.55"
						/>
						<circle
							cx="50"
							cy="50"
							r="3.2"
							fill="none"
							stroke="rgba(236,178,46,0.7)"
							strokeWidth="0.55"
						/>
					</svg>

					<div className="pointer-events-none absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-accent-gold/70 shadow-[0_0_8px_rgba(236,178,46,0.45)]" />

					{WHEEL_SLOT_ORDER.map((slot) => {
						const expr = slotted[slot];
						const info = expr
							? expressionMeta.get(expr.asset_id.toLowerCase())
							: undefined;
						return (
							<button
								key={slot}
								type="button"
								disabled={!expr}
								title={info?.name}
								aria-label={info?.name || slot}
								className={`group absolute ${WHEEL_SLOT_CLASS[slot]} flex h-16 w-16 items-center justify-center rounded-full bg-transparent transition-transform duration-200 ${
									expr
										? "cursor-pointer hover:scale-110"
										: "cursor-default opacity-30"
								}`}
								onMouseEnter={() => expr && handleExpressionHover(expr)}
							>
								<div className="pointer-events-none absolute inset-1 rounded-full bg-accent-cyan/0 opacity-0 blur-md transition-all duration-200 group-hover:bg-accent-cyan/25 group-hover:opacity-100" />
								<WheelIcon src={info?.icon} />
							</button>
						);
					})}
				</div>
			</section>
		);
	};

	return (
		<div className="flex h-full min-h-0 flex-col overflow-hidden">
			{/* Player Header — card banner behind name/rank */}
			<div className="relative shrink-0 overflow-hidden border-b border-border/50">
				{cardBannerUrl && (
					<>
						<CachedImage
							src={cardBannerUrl}
							alt=""
							silent
							softOpacity={0.48}
							className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[center_30%] select-none saturate-[0.85] brightness-95"
						/>
						{/* Left-heavy wash so name stays readable; right shows more art */}
						<div
							className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0d1117]/92 via-[#0d1117]/55 to-[#0d1117]/30"
							aria-hidden
						/>
						<div
							className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[#0d1117]/70"
							aria-hidden
						/>
					</>
				)}
				{!cardBannerUrl && (
					<div className="absolute inset-0 bg-linear-to-b from-[#0d1117] to-transparent" />
				)}

				<div className="relative z-10 p-2.5">
					<div className="flex items-center gap-2.5">
						{agentIcon ? (
							<div className="relative shrink-0" title={selectedAgentTitle}>
								<img
									src={agentIcon}
									alt=""
									className="w-10 h-10 rounded-full object-cover"
									style={{
										boxShadow: `0 0 12px ${agentColor}40`,
										border: `2px solid ${agentColor}`,
									}}
								/>
								{selectedAgentBadge > 0 && (
									<span
										className={`pointer-events-none absolute -bottom-0.5 -right-0.5 min-w-[18px] h-[16px] px-1 rounded-full bg-[#0d1117]/95 border text-[9px] font-bold tabular-nums leading-none flex items-center justify-center shadow-[0_1px_4px_rgba(0,0,0,0.9)] ${
											selectedAgentBadge >= 20
												? "text-accent-gold border-accent-gold/60"
												: selectedAgentBadge >= 10
													? "text-accent-cyan border-accent-cyan/60"
													: "text-primary border-white/30"
										}`}
									>
										{selectedAgentBadge}
									</span>
								)}
							</div>
						) : (
							<div className="w-10 h-10 rounded-full bg-card border border-border shrink-0" />
						)}
						<div className="flex-1 min-w-0">
							<div className="flex items-center gap-2">
								<button
									onClick={copyName}
									title={
										isAuthor
											? t("player.authorHint")
											: selectedPlayer.name_from_history
												? t("player.rememberedNameHint", { name: selectedPlayer.name })
												: selectedPlayer.name
									}
									className={`text-[13px] truncate text-left max-w-30 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] transition-colors ${
										isAuthor
											? AUTHOR_NAME_CLASS
											: selectedPlayer.name_from_history
												? "italic font-semibold text-secondary underline decoration-dotted underline-offset-2 decoration-white/30 hover:text-secondary/80"
												: "font-bold text-primary hover:text-accent-cyan"
									}`}
								>
									{selectedPlayer.name}
								</button>
								{!selectedPlayer.is_me && (
									<EncounterCount count={selectedPlayer.times_seen} />
								)}
								{isAuthor && (
									<AuthorCrown
										className="w-3 h-3 text-accent-gold drop-shadow-[0_0_5px_rgba(236,178,46,0.75)]"
										title={t("player.authorHint")}
									/>
								)}
								{isOverlayUser && (
									<OverlayUserMark title={t("player.overlayUserHint")} />
								)}

								{/* Recent Encounter Badge */}
								{selectedPlayer.previous_encounter && (
									<div
										className="px-1.5 py-0.5 rounded-[4px] bg-accent-cyan/10 border border-accent-cyan/30 flex items-center gap-1 shrink-0 animate-pulse backdrop-blur-[2px]"
										title={`${t(`player.recentEncounter${selectedPlayer.previous_encounter}`)}${selectedPlayer.previous_encounter_was_enemy ? t("player.encounterEnemySuffix") : ""}`}
									>
										<div className="w-1 h-1 rounded-full bg-accent-cyan" />
										<span className="text-[8px] font-bold text-accent-cyan uppercase tracking-tighter">
											{`${t(`player.recentEncounterShort${selectedPlayer.previous_encounter}`)}${selectedPlayer.previous_encounter_was_enemy ? t("player.encounterEnemySuffix") : ""}`}
										</span>
									</div>
								)}

								{/* Translate Button */}
								<button
									onClick={handleTranslate}
									className={`p-1 rounded-full border transition-colors ${
										isTranslating
											? "text-accent-cyan border-accent-cyan/30 bg-accent-cyan/10 cursor-wait"
											: translatedName === "Hata"
												? "text-accent-red border-accent-red/30 bg-accent-red/10 hover:bg-accent-red/20"
												: translateDone
													? "text-success border-success/30 bg-success/10 cursor-default"
													: "text-accent-cyan/90 border-accent-cyan/30 bg-accent-cyan/10 hover:text-accent-cyan hover:bg-accent-cyan/20 hover:border-accent-cyan/60"
									}`}
									title={
										translatedName === "Hata"
											? t("player.translateFailed")
											: translateDone
												? t("player.translated")
												: t("player.translate")
									}
								>
									{isTranslating ? (
										<LoaderCircle className="w-3 h-3 animate-spin" />
									) : (
										<Languages className="w-3 h-3" strokeWidth={2.2} />
									)}
								</button>
							</div>

							{selectedPlayer.puuid && (
								<input
									ref={noteInputRef}
									type="text"
									value={noteDraft}
									maxLength={140}
									placeholder={t("player.notePlaceholder")}
									onChange={(e) => setNoteDraft(e.target.value.slice(0, 140))}
									onBlur={() => setPlayerNote(selectedPlayer.puuid, noteDraft)}
									className="mt-1 h-7 w-full bg-black/30 border border-white/[0.08] rounded-sm px-2 text-[11px] text-white placeholder:text-secondary/50 focus:outline-none focus:border-accent-gold/40"
								/>
							)}

							{translatedName ? (
								<div className="text-[10px] text-[#f5d78e] font-medium italic -mt-0.5 truncate drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
									{translatedName}
									{detectedLang && (
										<span className="not-italic text-[#f5d78e]/70 font-normal ml-1">
											({langDisplayName(detectedLang, locale)})
										</span>
									)}
								</div>
							) : null}

							{copied && (
								<span className="text-[9px] text-success block -mt-0.5">
									{t("player.copied")}
								</span>
							)}
							{isAuthor && (
								<div className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded px-1 py-px bg-accent-gold/12 border border-accent-gold/25">
									<span className="text-[9px] font-semibold tracking-wide text-accent-gold uppercase truncate leading-tight">
										{t("player.authorBadge")}
									</span>
								</div>
							)}
							{isOverlayUser && (
								<div className="mt-0.5 inline-flex max-w-full items-center gap-1 rounded px-1 py-px border border-white/15">
									<span className="text-[9px] font-semibold tracking-wide text-secondary uppercase truncate leading-tight">
										{t("player.overlayUserBadge")}
									</span>
								</div>
							)}


							<div className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
								{selectedPlayer.agent && (
									<span
										className="shrink-0 font-display text-[11px] font-semibold whitespace-nowrap"
										style={{ color: agentColor }}
									>
										{selectedPlayer.agent.charAt(0).toUpperCase() +
											selectedPlayer.agent.slice(1)}
									</span>
								)}
								{selectedPlayer.rank_tier > 0 && (
									<span
										className="shrink-0 font-display text-[11px] font-semibold whitespace-nowrap"
										style={{ color: rankColor }}
									>
										{rankName}
									</span>
								)}

								{/* Peak Rank Compact Display */}
								{peakRank && peakRank.tier > selectedPlayer.rank_tier && (
									<>
										<span className="shrink-0 text-[9px] text-secondary/50">•</span>
										<div
											className="flex min-w-0 items-center gap-1 overflow-hidden"
											title={`${t("player.peak")}: ${getLocalizedRank(peakRank.tier, locale)}`}
										>
											<span className="shrink-0 text-[9px] font-extrabold text-primary/85 uppercase tracking-wider">
												{t("player.peak")}
											</span>
											<span
												className="truncate font-display text-[11px] font-semibold whitespace-nowrap"
												style={{ color: peakRank.rank_color }}
											>
												{getLocalizedRank(peakRank.tier, locale)}
											</span>
										</div>
									</>
								)}
							</div>
						</div>
					</div>
				</div>
			</div>

			{!selectedPlayer.is_me && gameName && gameTag && (
                <button type="button" onClick={() => void addFriend()} disabled={isFriend || isPending || addingPuuid !== null}
                    className="mx-3 my-2 flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-accent-cyan/20 px-2 py-1.5 text-[10px] text-accent-cyan hover:bg-accent-cyan/10 disabled:opacity-50 disabled:cursor-default">
                    {adding ? <LoaderCircle className="h-3 w-3 animate-spin" /> : isFriend ? <Check className="h-3 w-3" /> : isPending ? <Clock className="h-3 w-3" /> : <UserPlus className="h-3 w-3" />}
                    {friendLabel}
                </button>
            )}
			{/* Skins / regulars content */}
			<div
				className="min-h-0 flex-1 overflow-y-auto"
				data-regulars-scroll
				onMouseLeave={() => setHoveredWeapon(null)}
			>
				{fromFriends || playerSubView === "regulars" ? (
					renderRegularsView()
				) : (
					<>
						<div className="px-2 pt-2 space-y-2">
							{renderRegularsEntry()}
							{renderAgentMastery()}
						</div>

						{loading && (
							<div className="flex items-center justify-center py-8">
								<div className="w-5 h-5 border-2 border-accent-cyan border-t-transparent rounded-full animate-spin" />
							</div>
						)}

						{error && (
							<div className="text-center py-6 text-error text-[10px]">{error}</div>
						)}

						{!loading && !error && (skins.length > 0 || expressions.length > 0) && (
							<div className="p-2 space-y-3">
								{/* PRIMARY - Grid of large cards */}
								{skins.length > 0 && (
								<section>
									<div className="flex items-center gap-1.5 mb-1.5 px-1">
										<div className="w-1 h-3 bg-accent-cyan rounded-full" />
										<span className="section-title text-accent-cyan/80">
											{t("weapons.primary")}
										</span>
									</div>
									{/* An odd last card sits in the right column. */}
									<div className="grid grid-cols-2 gap-1.5 [&>*:last-child:nth-child(odd)]:col-start-2">
										{WEAPON_CATEGORIES.primary.map((id) =>
											renderWeaponCard(id, true),
										)}
									</div>
								</section>
								)}

								{/* SECONDARY - Compact list */}
								{skins.length > 0 && (
								<section>
									<div className="flex items-center gap-1.5 mb-1 px-1">
										<div className="w-1 h-3 bg-accent-gold/70 rounded-full" />
										<span className="section-title text-accent-gold/70">
											{t("weapons.secondary")}
										</span>
									</div>
									<div className="space-y-0.5">
										{WEAPON_CATEGORIES.secondary.map((id) => renderWeaponCard(id))}
									</div>
								</section>
								)}

								{/* OTHER - Compact list */}
								{skins.length > 0 && (
								<section>
									<div className="flex items-center gap-1.5 mb-1 px-1">
										<div className="w-1 h-3 bg-dim/50 rounded-full" />
										<span className="section-title text-secondary">
											{t("weapons.other")}
										</span>
									</div>
									<div className="space-y-0.5">
										{WEAPON_CATEGORIES.other.map((id) => renderWeaponCard(id))}
									</div>
								</section>
								)}

								{renderExpressionWheel()}
							</div>
						)}

						{!loading && !error && skins.length === 0 && expressions.length === 0 && (
							<div className="text-center py-6 text-dim text-[10px]">
								{inMatch ? t("player.noSkinData") : t("player.loadoutNeedsMatch")}
							</div>
						)}
					</>
				)}
			</div>
		</div>
	);
}
