import { create } from "zustand";
import { invokeCommand } from "../utils/ipc";
import type { AgentMasteryEntry } from "../lib/types";

const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  data: AgentMasteryEntry[];
  fetchedAt: number;
}

interface AgentMasteryStore {
  cache: Map<string, CacheEntry>;
  loading: Set<string>;
  fetchMastery: (puuid: string) => Promise<void>;
  getMastery: (puuid: string) => AgentMasteryEntry[] | null;
  isLoading: (puuid: string) => boolean;
  clearCache: () => void;
}

export const useAgentMasteryStore = create<AgentMasteryStore>((set, get) => ({
  cache: new Map(),
  loading: new Set(),

  fetchMastery: async (puuid: string) => {
    if (!puuid) return;
    const { cache, loading } = get();
    const existing = cache.get(puuid);
    if (existing && Date.now() - existing.fetchedAt < CACHE_TTL_MS) return;
    if (loading.has(puuid)) return;

    set((state) => {
      const nextLoading = new Set(state.loading);
      nextLoading.add(puuid);
      return { loading: nextLoading };
    });

    try {
      const data = await invokeCommand<AgentMasteryEntry[]>(
        "get_player_agent_mastery",
        { puuid },
        { suppressErrorToast: true },
      );
      set((state) => {
        const nextCache = new Map(state.cache);
        if (Array.isArray(data)) {
          nextCache.set(puuid, { data, fetchedAt: Date.now() });
        }
        const nextLoading = new Set(state.loading);
        nextLoading.delete(puuid);
        return { cache: nextCache, loading: nextLoading };
      });
    } catch {
      set((state) => {
        const nextLoading = new Set(state.loading);
        nextLoading.delete(puuid);
        return { loading: nextLoading };
      });
    }
  },

  getMastery: (puuid: string) => {
    const entry = get().cache.get(puuid);
    if (!entry) return null;
    if (Date.now() - entry.fetchedAt >= CACHE_TTL_MS) return null;
    return entry.data;
  },

  isLoading: (puuid: string) => get().loading.has(puuid),

  clearCache: () => {
    set({ cache: new Map(), loading: new Set() });
  },
}));
