use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::state::AppState;

#[cfg(windows)]
#[path = "overlay_slide.rs"]
mod slide;

pub struct OverlayWindowState {
    frontend_visible: AtomicBool,
    #[cfg(windows)]
    motion: slide::Motion,
}

impl Default for OverlayWindowState {
    fn default() -> Self {
        Self {
            frontend_visible: AtomicBool::new(true),
            #[cfg(windows)]
            motion: slide::Motion::default(),
        }
    }
}

#[derive(Clone, Copy)]
enum Visibility {
    Hidden,
    Minimized,
    Shown,
}

impl Visibility {
    fn concealed(minimize_to_tray: bool) -> Self {
        if minimize_to_tray {
            Self::Hidden
        } else {
            Self::Minimized
        }
    }
}

fn is_shown(window: &WebviewWindow) -> tauri::Result<bool> {
    Ok(window.is_visible()? && !window.is_minimized()?)
}

/// Keep rendering and chat alerts in sync with the native window, including taskbar restores.
pub fn sync_visibility(window: &WebviewWindow) {
    let Ok(visible) = is_shown(window) else {
        return;
    };
    let state = window.state::<AppState>();
    if state.webview_visible.swap(visible, Ordering::Relaxed) != visible {
        #[cfg(windows)]
        let _ = window.with_webview(move |webview| unsafe {
            if let Err(e) = webview.controller().SetIsVisible(visible) {
                tracing::warn!("[WebView] SetIsVisible({visible}) failed: {e}");
            }
        });
    }

    let overlay = window.state::<OverlayWindowState>();
    // Keep the WebView painting during the slide and leave the frontend layout
    // alone until the window reaches its destination.
    #[cfg(windows)]
    if visible && overlay.motion.target_shown().is_some() {
        return;
    }
    if overlay.frontend_visible.swap(visible, Ordering::Relaxed) != visible {
        if let Err(error) = window.emit("overlay-visibility-changed", visible) {
            tracing::warn!("Failed to notify the overlay of a visibility change: {error}");
        }
    }
}

#[cfg(windows)]
fn apply_visibility(window: &WebviewWindow, visibility: Visibility) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOWMINNOACTIVE, SW_SHOWNA,
        SW_SHOWNOACTIVATE,
    };

    let hwnd = HWND(window.hwnd().map_err(|e| e.to_string())?.0 as _);
    let was_minimized = unsafe { IsIconic(hwnd).as_bool() };
    // Tao's regular show/restore activates the overlay, which can minimize the game.
    let action = match visibility {
        Visibility::Hidden => SW_HIDE,
        Visibility::Minimized => SW_SHOWMINNOACTIVE,
        Visibility::Shown if was_minimized => SW_SHOWNOACTIVATE,
        Visibility::Shown => SW_SHOWNA,
    };
    // ShowWindow returns the previous visibility, so check the resulting state.
    let (visible, minimized) = unsafe {
        let _ = ShowWindow(hwnd, action);
        (IsWindowVisible(hwnd).as_bool(), IsIconic(hwnd).as_bool())
    };
    let applied = match visibility {
        Visibility::Hidden => !visible,
        Visibility::Minimized => minimized,
        Visibility::Shown => visible && !minimized,
    };
    if !applied {
        return Err("Could not change overlay window visibility".into());
    }
    if was_minimized && !minimized {
        // Tao reads the restored HWND and clears its cached minimize flag.
        window.unminimize().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_visibility(window: &WebviewWindow, visibility: Visibility) -> Result<(), String> {
    match visibility {
        Visibility::Hidden => window.hide(),
        Visibility::Minimized => window.minimize(),
        Visibility::Shown => window.unminimize().and_then(|()| window.show()),
    }
    .map_err(|e| e.to_string())
}

fn change_visibility(
    window: &WebviewWindow,
    visibility: Visibility,
    focus: bool,
) -> Result<(), String> {
    apply_visibility(window, visibility)?;
    #[cfg(windows)]
    window.state::<OverlayWindowState>().motion.cancel(window);
    sync_visibility(window);
    if focus {
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn transition_visibility(
    window: &WebviewWindow,
    visibility: Visibility,
    docked: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    if docked
        && !matches!(visibility, Visibility::Minimized)
        && !window.is_minimized().map_err(|e| e.to_string())?
    {
        match slide::animate(window, matches!(visibility, Visibility::Shown)) {
            Ok(()) => return Ok(()),
            Err(error) => tracing::warn!("Could not animate the docked overlay: {error}"),
        }
    }
    change_visibility(
        window,
        visibility,
        docked && matches!(visibility, Visibility::Shown),
    )
}

#[tauri::command]
pub async fn hide_overlay(
    window: WebviewWindow,
    minimize_to_tray: bool,
    docked: bool,
) -> Result<(), String> {
    let (done, result) = tokio::sync::oneshot::channel();
    let overlay = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = done.send(transition_visibility(
                &overlay,
                Visibility::concealed(minimize_to_tray),
                docked,
            ));
        })
        .map_err(|e| e.to_string())?;
    result.await.map_err(|e| e.to_string())?
}

pub fn show_overlay(app: &AppHandle) {
    on_main_window(app, |window| {
        change_visibility(window, Visibility::Shown, true)
    });
}

pub fn toggle_overlay(app: &AppHandle, minimize_to_tray: bool, focus_on_show: bool) {
    on_main_window(app, move |window| {
        let shown = is_shown(window).map_err(|e| e.to_string())?;
        // The HWND stays visible while sliding out. Toggle its destination while it moves.
        #[cfg(windows)]
        let shown = shown
            && window
                .state::<OverlayWindowState>()
                .motion
                .target_shown()
                .unwrap_or(true);
        let target = if shown {
            Visibility::concealed(minimize_to_tray)
        } else {
            Visibility::Shown
        };
        transition_visibility(window, target, focus_on_show)
    });
}

fn on_main_window(
    app: &AppHandle,
    action: impl FnOnce(&WebviewWindow) -> Result<(), String> + Send + 'static,
) {
    if let Some(window) = app.get_webview_window("main") {
        let overlay = window.clone();
        if let Err(error) = window.run_on_main_thread(move || {
            if let Err(error) = action(&overlay) {
                tracing::error!("Could not change overlay visibility: {error}");
            }
        }) {
            tracing::error!("Could not schedule an overlay visibility change: {error}");
        }
    }
}
