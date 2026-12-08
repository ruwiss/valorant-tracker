import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import {
  availableMonitors, cursorPosition, getCurrentWindow, monitorFromPoint, primaryMonitor,
} from "@tauri-apps/api/window";
import { invokeCommand } from "../utils/ipc";
import { BASE_WIDTH } from "../lib/windowLayout";
import { usePanelStore, mainOverlayPosition, positionMainOverlay } from "./panelStore";

/**
 * Zustand persist writes on EVERY set(), including before rehydrate finishes.
 * A pre-hydrate set() would partialize the in-memory defaults and overwrite
 * localStorage (e.g. wiping a custom auto-lock delay back to 5/6).
 * Gate writes until the first rehydrate completes.
 */
let settingsPersistWritable = false;

const hydrationSafeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    if (!settingsPersistWritable) return;
    try {
      localStorage.setItem(name, value);
    } catch (e) {
      console.error("Failed to persist settings:", e);
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

/** Run after settings rehydrate (or immediately if already hydrated). */
function afterSettingsHydrated(fn: () => void) {
  if (useSettingsStore.persist.hasHydrated()) {
    fn();
    return;
  }
  const unsub = useSettingsStore.persist.onFinishHydration(() => {
    unsub();
    fn();
  });
}

interface WindowPosition {
  x: number;
  y: number;
}

export type WindowStyle = "free" | "docked";

interface SettingsState {
  chatSidePanel: boolean;
  hotkey: string;
  windowPosition: WindowPosition | null;
  contactInfo: ContactInfo | null;
  windowStyle: WindowStyle;
  autoLockDelaySeconds: number;
  discordRpcEnabled: boolean;
  /** Hide to tray (true, default) vs normal taskbar minimize (false). */
  minimizeToTray: boolean;
  /** First-launch tip toast; shown once then persisted as seen. */
  hasSeenWelcome: boolean;
  /** App version whose changelog card was dismissed. Null until the first launch records it. */
  lastSeenChangelogVersion: string | null;
  /** 1 after the untouched 5s lock-delay default moved to 6s. */
  lockDelayDefaultRev: number;
}

interface SettingsStore extends SettingsState {
  setChatSidePanel: (enabled: boolean) => void;
  isHotkeyPaused: boolean;
  setHotkey: (key: string) => Promise<boolean>;
  setWindowPosition: (pos: WindowPosition) => void;
  registerHotkey: () => Promise<void>;
  pauseHotkey: () => Promise<boolean>;
  resumeHotkey: () => Promise<void>;
  restoreWindowPosition: () => Promise<void>;
  saveCurrentPosition: () => Promise<void>;
  hideWindow: () => Promise<void>;
  isWindowVisible: boolean;
  contactInfo: ContactInfo | null;
  fetchContactInfo: () => Promise<void>;
  setWindowStyle: (style: WindowStyle) => Promise<void>;
  dockWindow: () => Promise<void>;
  setAutoLockDelaySeconds: (seconds: number) => void;
  syncAutoLockDelay: () => void;
  setDiscordRpcEnabled: (enabled: boolean) => void;
  syncDiscordRpc: () => void;
  setMinimizeToTray: (enabled: boolean) => void;
  markWelcomeSeen: () => void;
  markChangelogSeen: (version: string) => void;
  /** Bumps when dev settings asks to open the changelog card. Not persisted. */
  changelogPreviewTick: number;
  requestChangelogPreview: () => void;
}

const DEFAULT_AUTO_LOCK_DELAY_SECONDS = 6;
const LOCK_DELAY_DEFAULT_REV = 1;

/** 1s–10s, in half-second steps. */
const clampAutoLockDelay = (seconds: number) => {
  if (!Number.isFinite(seconds)) return DEFAULT_AUTO_LOCK_DELAY_SECONDS;
  const snapped = Math.round(seconds * 2) / 2;
  return Math.min(10, Math.max(1, snapped));
};

export interface ContactInfo {
  telegram?: { username: string; url: string; icon: string };
  discord?: { username: string; url: string; icon: string };
  r10?: { username: string; url: string; icon: string };
  email?: { address: string; url: string; icon: string };
}

let hotkeyQueue = Promise.resolve();

function queueHotkeyChange<T>(change: () => Promise<T>) {
  const result = hotkeyQueue.then(change);
  hotkeyQueue = result.then(() => {}, () => {});
  return result;
}

async function applyHotkey(key: string | null) {
  try {
    await invokeCommand("set_overlay_hotkey", { key }, { suppressErrorToast: true });
    return true;
  } catch {
    return false;
  }
}

function syncHotkeyPreferences({ windowStyle, minimizeToTray }: SettingsState) {
  return invokeCommand("set_overlay_hotkey_preferences", {
    minimizeToTray,
    focusOnShow: windowStyle === "docked",
  }, { suppressErrorToast: true }).catch(() => {});
}

async function isPositionOnScreen({ x, y }: WindowPosition) {
  // Negative coordinates are valid on monitors left/above the primary.
  const monitors = await availableMonitors();
  return monitors.length === 0 || monitors.some(({ workArea, scaleFactor }) => (
    x + BASE_WIDTH * scaleFactor > workArea.position.x
    && x < workArea.position.x + workArea.size.width
    && y + 800 * scaleFactor > workArea.position.y
    && y < workArea.position.y + workArea.size.height
  ));
}

// availableMonitors() order is not guaranteed, so [0] can be a secondary screen.
// Dock to the screen the user is on, then the OS primary monitor.
async function activeMonitor() {
  const cursor = await cursorPosition().catch(() => null);
  return (cursor && await monitorFromPoint(cursor.x, cursor.y).catch(() => null))
    ?? await primaryMonitor().catch(() => null)
    ?? (await availableMonitors())[0]
    ?? null;
}

export async function syncOverlayVisibility(visible: boolean) {
  useSettingsStore.setState({ isWindowVisible: visible });
  if (!visible) return;

  try {
    if (useSettingsStore.getState().windowStyle === "free") {
      const onScreen = await isPositionOnScreen(await mainOverlayPosition());
      if (!useSettingsStore.getState().isWindowVisible) return;
      if (!onScreen) {
        await getCurrentWindow().center();
        useSettingsStore.setState({ windowPosition: null });
      }
    }
    // Restoring a minimized window can reset its native width.
    await usePanelStore.getState().syncWindowToState({ restore: true });
  } catch (error) {
    console.error("Failed to restore overlay layout:", error);
  }
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set, get) => ({
      chatSidePanel: true,
      setChatSidePanel: (enabled) => {
        set({ chatSidePanel: enabled });
        void usePanelStore.getState().syncWindowToState();
      },
      hotkey: "F2",
      windowPosition: null,
      isHotkeyPaused: false,
      isWindowVisible: true,
      contactInfo: null,
      windowStyle: "docked" as WindowStyle, // Default docked
      autoLockDelaySeconds: DEFAULT_AUTO_LOCK_DELAY_SECONDS,
      discordRpcEnabled: true,
      minimizeToTray: true,
      hasSeenWelcome: false,
      lastSeenChangelogVersion: null,
      lockDelayDefaultRev: LOCK_DELAY_DEFAULT_REV,
      changelogPreviewTick: 0,

      markWelcomeSeen: () => {
        set({ hasSeenWelcome: true });
      },

      markChangelogSeen: (version: string) => {
        set({ lastSeenChangelogVersion: version });
      },

      requestChangelogPreview: () => {
        set((state) => ({ changelogPreviewTick: state.changelogPreviewTick + 1 }));
      },

      setAutoLockDelaySeconds: (seconds: number) => {
        const autoLockDelaySeconds = clampAutoLockDelay(seconds);
        set({ autoLockDelaySeconds });
        invokeCommand("set_auto_lock_delay", { seconds: autoLockDelaySeconds }).catch(console.error);
      },

      // Push persisted delay to backend only AFTER rehydrate (never write defaults first).
      syncAutoLockDelay: () => {
        afterSettingsHydrated(() => {
          const autoLockDelaySeconds = clampAutoLockDelay(get().autoLockDelaySeconds);
          invokeCommand("set_auto_lock_delay", { seconds: autoLockDelaySeconds }).catch(console.error);
        });
      },

      setDiscordRpcEnabled: (enabled: boolean) => {
        set({ discordRpcEnabled: enabled });
        invokeCommand("set_discord_rpc", { enabled }).catch(console.error);
      },

      // Push the persisted Discord RPC preference to the (fresh) backend on startup.
      syncDiscordRpc: () => {
        afterSettingsHydrated(() => {
          invokeCommand("set_discord_rpc", { enabled: get().discordRpcEnabled }).catch(console.error);
        });
      },

      setMinimizeToTray: (enabled: boolean) => {
        set({ minimizeToTray: enabled });
        void syncHotkeyPreferences(get());
      },

      fetchContactInfo: async () => {
        try {
          const response = await fetch("https://raw.githubusercontent.com/ruwiss/valorant-tracker/main/raw/contact.json");
          if (response.ok) {
            const data = await response.json();
            set({ contactInfo: data });
          }
        } catch (e) {
          console.error("Failed to fetch contact info:", e);
        }
      },

      setHotkey: (newKey) => queueHotkeyChange(async () => {
        if (await applyHotkey(newKey)) {
          set({ hotkey: newKey, isHotkeyPaused: false });
          return true;
        }
        const { hotkey, isHotkeyPaused } = get();
        if (isHotkeyPaused && newKey !== hotkey && await applyHotkey(hotkey)) {
          set({ isHotkeyPaused: false });
        }
        return false;
      }),

      setWindowPosition: (pos: WindowPosition) => {
        set({ windowPosition: pos });
      },

      registerHotkey: () => queueHotkeyChange(async () => {
        await syncHotkeyPreferences(get());
        if (!get().isHotkeyPaused) await applyHotkey(get().hotkey);
      }),

      pauseHotkey: () => queueHotkeyChange(async () => {
        if (get().isHotkeyPaused) return true;
        const paused = await applyHotkey(null);
        if (paused) {
          set({ isHotkeyPaused: true });
        }
        return paused;
      }),

      resumeHotkey: () => queueHotkeyChange(async () => {
        const { hotkey, isHotkeyPaused } = get();
        if (isHotkeyPaused && await applyHotkey(hotkey)) {
          set({ isHotkeyPaused: false });
        }
      }),

      restoreWindowPosition: async () => {
        const { windowPosition, windowStyle } = get();

        // If docked mode, use dockWindow instead
        if (windowStyle === "docked") {
          await get().dockWindow();
          return;
        }

        if (windowPosition) {
          try {
            const win = getCurrentWindow();

            if (!(await isPositionOnScreen(windowPosition))) {
              await win.center();
              set({ windowPosition: null });
              return;
            }

            await positionMainOverlay(windowPosition.x, windowPosition.y);
          } catch (error) {
            console.error("Failed to restore window position:", error);
          }
        }
      },

      saveCurrentPosition: async () => {
        // Don't save position in docked mode (position is managed by dockWindow)
        if (get().windowStyle === "docked") return;

        try {
          const win = getCurrentWindow();
          const isMaximized = await win.isMaximized();
          const isMinimized = await win.isMinimized();

          if (isMaximized || isMinimized) return;

          const pos = await mainOverlayPosition();

          // Guard against off-screen coordinates (windows minimize behavior)
          if (pos.x < -10000 || pos.y < -10000) return;

          set({ windowPosition: { x: pos.x, y: pos.y } });
        } catch (error) {
          console.error("Failed to save window position:", error);
        }
      },

      hideWindow: async () => {
        await get().saveCurrentPosition();
        const { minimizeToTray, windowStyle } = get();
        await invokeCommand("hide_overlay", { minimizeToTray, docked: windowStyle === "docked" }, {
          suppressErrorToast: true,
        }).catch(() => {});
      },

      setWindowStyle: async (style: WindowStyle) => {
        set({ windowStyle: style });
        void syncHotkeyPreferences(get());
        if (style === "docked") {
          await get().dockWindow();
        }
      },

      dockWindow: async () => {
        try {
          const win = getCurrentWindow();
          const monitor = await activeMonitor();
          if (!monitor) return;
          const screenHeight = monitor.size.height;

          // Get window size
          const winSize = await win.outerSize();

          // ALWAYS LEFT
          const x = monitor.workArea.position.x;

          // Center vertically
          const y = monitor.position.y + Math.round((screenHeight - winSize.height) / 2);

          await positionMainOverlay(x, y);
          await usePanelStore.getState().syncWindowToState({ reposition: true });
        } catch (error) {
          console.error("Failed to dock window:", error);
        }
      },
    }),
    {
      name: "valorant-tracker-settings-v3", // Version bumped to clear old state
      storage: createJSONStorage(() => hydrationSafeStorage),
      partialize: (state): SettingsState => ({
        chatSidePanel: state.chatSidePanel,
        hotkey: state.hotkey,
        windowPosition: state.windowPosition,
        contactInfo: state.contactInfo,
        windowStyle: state.windowStyle,
        autoLockDelaySeconds: state.autoLockDelaySeconds,
        discordRpcEnabled: state.discordRpcEnabled,
        minimizeToTray: state.minimizeToTray,
        hasSeenWelcome: state.hasSeenWelcome,
        lastSeenChangelogVersion: state.lastSeenChangelogVersion,
        lockDelayDefaultRev: state.lockDelayDefaultRev,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>;
        let autoLockDelaySeconds = clampAutoLockDelay(
          p.autoLockDelaySeconds ?? current.autoLockDelaySeconds,
        );
        let lockDelayDefaultRev = p.lockDelayDefaultRev ?? 0;
        // The old untouched default was 5. Move that once; a chosen 5 stays.
        if (lockDelayDefaultRev < LOCK_DELAY_DEFAULT_REV) {
          if (p.autoLockDelaySeconds === 5) autoLockDelaySeconds = DEFAULT_AUTO_LOCK_DELAY_SECONDS;
          lockDelayDefaultRev = LOCK_DELAY_DEFAULT_REV;
        }
        return {
          ...current,
          ...p,
          autoLockDelaySeconds,
          lockDelayDefaultRev,
          // Legacy saves without this key keep the default (tray).
          minimizeToTray: p.minimizeToTray ?? current.minimizeToTray,
        };
      },
      onRehydrateStorage: () => (_state, error) => {
        // Unlock persistence only after storage was read & merged into memory.
        // Pre-hydrate set() calls were no-ops so they could not wipe a custom delay.
        settingsPersistWritable = true;
        if (error) {
          console.error("Settings rehydrate failed:", error);
        }
      },
    }
  )
);
