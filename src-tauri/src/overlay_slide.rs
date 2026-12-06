use std::mem::size_of;
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tauri::{Manager, WebviewWindow};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowPlacement, GetWindowRect, IsIconic, SetWindowPlacement, SetWindowPos, SWP_NOACTIVATE,
    SWP_NOSIZE, SWP_NOZORDER, SW_SHOWMINNOACTIVE, WINDOWPLACEMENT,
};

use super::{apply_visibility, is_shown, sync_visibility, OverlayWindowState, Visibility};

const DURATION: Duration = Duration::from_millis(200);
const FRAME: Duration = Duration::from_millis(8);

#[derive(Default)]
pub(super) struct Motion(Mutex<Option<Transition>>);

impl Motion {
    pub(super) fn target_shown(&self) -> Option<bool> {
        self.0.lock().as_ref().map(|motion| motion.target_shown)
    }

    pub(super) fn cancel(&self, window: &WebviewWindow) {
        let motion = self.0.lock().take();
        if let Some(motion) = motion {
            if let Err(error) =
                hwnd(window).and_then(|hwnd| motion.slide.restore(hwnd).map_err(|e| e.to_string()))
            {
                tracing::warn!("Could not restore the docked overlay position: {error}");
            }
        }
    }
}

struct Transition {
    slide: Arc<Slide>,
    target_shown: bool,
    from: f64,
    progress: f64,
    started: Instant,
}

impl Transition {
    fn new(slide: Arc<Slide>, target_shown: bool, started: Instant) -> Self {
        let progress = if target_shown { 0.0 } else { 1.0 };
        Self {
            slide,
            target_shown,
            from: progress,
            progress,
            started,
        }
    }

    fn retarget(&mut self, target_shown: bool, now: Instant) {
        if self.target_shown != target_shown {
            self.target_shown = target_shown;
            self.from = self.progress;
            self.started = now;
        }
    }

    fn advance(&mut self, now: Instant) -> bool {
        let elapsed = now.duration_since(self.started).as_secs_f64() / DURATION.as_secs_f64();
        self.progress = if self.target_shown {
            (self.from + elapsed).min(1.0)
        } else {
            (self.from - elapsed).max(0.0)
        };
        if self.target_shown {
            self.progress == 1.0
        } else {
            self.progress == 0.0
        }
    }
}

struct Slide {
    bounds: RECT,
    normal_position: RECT,
}

impl Slide {
    fn new(hwnd: HWND) -> windows::core::Result<Self> {
        let mut bounds = RECT::default();
        unsafe { GetWindowRect(hwnd, &mut bounds)? };
        Ok(Self {
            bounds,
            normal_position: placement(hwnd)?.rcNormalPosition,
        })
    }

    fn move_at(&self, hwnd: HWND, progress: f64) -> windows::core::Result<()> {
        let eased = progress * progress * (3.0 - 2.0 * progress);
        let width = self.bounds.right - self.bounds.left;
        let x = self.bounds.left - (f64::from(width) * (1.0 - eased)).round() as i32;
        move_window(hwnd, x, self.bounds.top)
    }

    fn restore(&self, hwnd: HWND) -> windows::core::Result<()> {
        if unsafe { IsIconic(hwnd).as_bool() } {
            // The taskbar may have minimized the window during the slide.
            let mut saved = placement(hwnd)?;
            saved.rcNormalPosition = self.normal_position;
            saved.showCmd = SW_SHOWMINNOACTIVE.0 as u32;
            unsafe { SetWindowPlacement(hwnd, &saved) }
        } else {
            move_window(hwnd, self.bounds.left, self.bounds.top)
        }
    }
}

fn hwnd(window: &WebviewWindow) -> Result<HWND, String> {
    Ok(HWND(window.hwnd().map_err(|e| e.to_string())?.0 as _))
}

fn placement(hwnd: HWND) -> windows::core::Result<WINDOWPLACEMENT> {
    let mut placement = WINDOWPLACEMENT {
        length: size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    unsafe { GetWindowPlacement(hwnd, &mut placement)? };
    Ok(placement)
}

fn move_window(hwnd: HWND, x: i32, y: i32) -> windows::core::Result<()> {
    unsafe {
        SetWindowPos(
            hwnd,
            None,
            x,
            y,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
        )
    }
}

pub(super) fn animate(window: &WebviewWindow, target_shown: bool) -> Result<(), String> {
    let overlay = window.state::<OverlayWindowState>();
    let shown = is_shown(window).map_err(|e| e.to_string())?;
    if shown {
        if let Some(motion) = overlay.motion.0.lock().as_mut() {
            motion.retarget(target_shown, Instant::now());
            return Ok(());
        }
    } else {
        overlay.motion.cancel(window);
    }
    if shown == target_shown {
        return Ok(());
    }

    let hwnd = hwnd(window)?;
    let slide = Arc::new(Slide::new(hwnd).map_err(|e| e.to_string())?);
    *overlay.motion.0.lock() = Some(Transition::new(slide.clone(), target_shown, Instant::now()));
    if target_shown {
        let staged = slide
            .move_at(hwnd, 0.0)
            .map_err(|e| e.to_string())
            .and_then(|()| apply_visibility(window, Visibility::Shown));
        if let Err(error) = staged {
            overlay.motion.cancel(window);
            return Err(error);
        }
        sync_visibility(window);
        if let Some(motion) = overlay.motion.0.lock().as_mut() {
            motion.started = Instant::now();
        }
    }

    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        let mut frames = tokio::time::interval(FRAME);
        frames.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            frames.tick().await;
            let (done, frame) = tokio::sync::oneshot::channel();
            let overlay = window.clone();
            let slide = slide.clone();
            if window
                .run_on_main_thread(move || {
                    let _ = done.send(draw_frame(&overlay, &slide));
                })
                .is_err()
                || !frame.await.unwrap_or(false)
            {
                break;
            }
        }
    });
    Ok(())
}

fn draw_frame(window: &WebviewWindow, slide: &Arc<Slide>) -> bool {
    let overlay = window.state::<OverlayWindowState>();
    let (target_shown, progress, finished) = {
        let mut motion = overlay.motion.0.lock();
        let Some(motion) = motion
            .as_mut()
            .filter(|active| Arc::ptr_eq(&active.slide, slide))
        else {
            return false;
        };
        let finished = motion.advance(Instant::now());
        (motion.target_shown, motion.progress, finished)
    };

    let shown = is_shown(window).unwrap_or(false);
    if shown {
        match hwnd(window).and_then(|hwnd| slide.move_at(hwnd, progress).map_err(|e| e.to_string()))
        {
            Ok(()) if !finished => return true,
            Ok(()) => {}
            Err(error) => tracing::warn!("Could not move the docked overlay: {error}"),
        }
    }

    if shown && !target_shown {
        if let Err(error) = apply_visibility(window, Visibility::Hidden) {
            tracing::warn!("Could not hide the docked overlay: {error}");
        }
    }
    overlay.motion.cancel(window);
    sync_visibility(window);
    if shown && target_shown {
        if let Err(error) = window.set_focus() {
            tracing::warn!("Could not focus the docked overlay: {error}");
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, IsWindowVisible, ShowWindow, SW_HIDE, SW_SHOWNA,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    struct TestWindow(HWND);

    impl Drop for TestWindow {
        fn drop(&mut self) {
            let _ = unsafe { DestroyWindow(self.0) };
        }
    }

    #[test]
    fn docked_window_slides_both_ways_and_reverses_without_jumping() {
        // Keep this test window offscreen and outside the taskbar while visible.
        let window = TestWindow(unsafe {
            CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                -16000,
                -16000,
                400,
                800,
                None,
                None,
                None,
                None,
            )
            .expect("create native window")
        });
        let slide = Arc::new(Slide::new(window.0).expect("read native bounds"));
        let x = || {
            let mut bounds = RECT::default();
            unsafe { GetWindowRect(window.0, &mut bounds).expect("read frame position") };
            bounds.left
        };
        let docked_x = x();

        slide.move_at(window.0, 0.0).unwrap();
        assert!(!unsafe { IsWindowVisible(window.0).as_bool() });
        assert_eq!(x(), docked_x - 400);
        let _ = unsafe { ShowWindow(window.0, SW_SHOWNA) };
        assert!(unsafe { IsWindowVisible(window.0).as_bool() });
        let started = Instant::now();
        let mut motion = Transition::new(slide.clone(), true, started);
        let halfway = started + DURATION / 2;
        assert!(!motion.advance(halfway));
        slide.move_at(window.0, motion.progress).unwrap();
        assert_eq!(x(), docked_x - 200);

        // Reverse after the last rendered frame. The next frame starts at that
        // position, even if the keypress arrived between two timer ticks.
        let keypress = halfway + FRAME / 2;
        motion.retarget(false, keypress);
        assert!(!motion.advance(keypress));
        slide.move_at(window.0, motion.progress).unwrap();
        assert_eq!(x(), docked_x - 200);
        assert!(motion.advance(keypress + DURATION / 2));
        slide.move_at(window.0, motion.progress).unwrap();
        assert_eq!(x(), docked_x - 400);
        assert!(unsafe { IsWindowVisible(window.0).as_bool() });
        let _ = unsafe { ShowWindow(window.0, SW_HIDE) };
        slide.restore(window.0).unwrap();
        assert!(!unsafe { IsWindowVisible(window.0).as_bool() });
        assert_eq!(x(), docked_x);

        let reopened = Slide::new(window.0).unwrap();
        reopened.move_at(window.0, 0.0).unwrap();
        assert_eq!(x(), docked_x - 400);
        reopened.move_at(window.0, 1.0).unwrap();
        assert_eq!(x(), docked_x);

        let mut closing = Transition::new(slide, false, started);
        assert!(!closing.advance(halfway));
        reopened.move_at(window.0, closing.progress).unwrap();
        assert_eq!(x(), docked_x - 200);
        closing.retarget(true, keypress);
        assert!(!closing.advance(keypress));
        assert_eq!(closing.progress, 0.5);
        assert!(closing.advance(keypress + DURATION / 2));
        reopened.move_at(window.0, closing.progress).unwrap();
        assert_eq!(x(), docked_x);
    }
}
