use parking_lot::RwLock;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};
use tokio::sync::Mutex;

pub struct OverlayHotkey {
    shortcut: Mutex<Option<Shortcut>>,
    preferences: RwLock<Preferences>,
}

#[derive(Clone, Copy)]
struct Preferences {
    minimize_to_tray: bool,
    focus_on_show: bool,
}

impl Default for OverlayHotkey {
    fn default() -> Self {
        Self {
            shortcut: Mutex::new(None),
            preferences: RwLock::new(Preferences {
                minimize_to_tray: true,
                focus_on_show: true,
            }),
        }
    }
}

#[tauri::command]
pub fn set_overlay_hotkey_preferences(
    hotkey: State<'_, OverlayHotkey>,
    minimize_to_tray: bool,
    focus_on_show: bool,
) {
    *hotkey.preferences.write() = Preferences {
        minimize_to_tray,
        focus_on_show,
    };
}

#[tauri::command]
pub async fn set_overlay_hotkey(app: AppHandle, key: Option<String>) -> Result<(), String> {
    let next = key
        .as_deref()
        .map(str::parse::<Shortcut>)
        .transpose()
        .map_err(|e| e.to_string())?;
    let state = app.state::<OverlayHotkey>();
    let mut current = state.shortcut.lock().await;
    if *current == next {
        return Ok(());
    }

    let manager = app.global_shortcut();
    if let Some(shortcut) = next {
        // A conflicting replacement should leave the existing shortcut usable.
        manager.register(shortcut).map_err(|error| {
            tracing::warn!("Could not register overlay shortcut {shortcut}: {error}");
            error.to_string()
        })?;
    }
    if let Some(shortcut) = *current {
        if let Err(error) = manager.unregister(shortcut) {
            if let Some(next) = next {
                let _ = manager.unregister(next);
            }
            return Err(error.to_string());
        }
    }
    *current = next;
    Ok(())
}

pub fn on_shortcut(app: &AppHandle, _shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state == ShortcutState::Pressed {
        let preferences = *app.state::<OverlayHotkey>().preferences.read();
        let app = app.clone();
        // The plugin calls us while holding its shortcut lock. Post the window
        // change from a worker so Windows/WebView callbacks run after we return.
        tauri::async_runtime::spawn(async move {
            crate::overlay_window::toggle_overlay(
                &app,
                preferences.minimize_to_tray,
                preferences.focus_on_show,
            );
        });
    }
}
