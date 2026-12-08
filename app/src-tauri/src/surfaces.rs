//! The small windows beside the main one (card D-9): the pill, the summon bar and the tray
//! flyout. They are made once at start, hidden, so they appear without a page load, and all
//! three load the same UI bundle at their own hash route.
//!
//! This module holds what they share: their labels and routes, the placement maths (pure, in
//! physical pixels, tested below), and the watcher that turns the voice `Phase` events into the
//! pill's visibility and the summon bar's hold-to-talk.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, Listener, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

use crate::voice::{self, Phase};
use crate::{pill, summon, window};

/// The labels double as the capability names in `capabilities/surfaces.json`.
pub const PILL: &str = "pill";
pub const SUMMON: &str = "summon";
pub const FLYOUT: &str = "flyout";

/// Sent to the main window to open a page: `{ "path": "/approvals/<id>" }`.
pub const NAVIGATE: &str = "navigate";
/// Sent to the summon window each time it is shown, so the page can focus its input and clear it.
pub const SUMMON_SHOWN: &str = "summon-shown";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Navigate {
    pub path: String,
}

/// A rectangle in physical pixels (a monitor, its work area, the tray icon).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

impl Rect {
    pub fn right(&self) -> i32 {
        self.x.saturating_add(to_i32(self.w))
    }
    pub fn bottom(&self) -> i32 {
        self.y.saturating_add(to_i32(self.h))
    }
    fn centre_x(&self) -> i32 {
        self.x.saturating_add(to_i32(self.w / 2))
    }
    fn centre_y(&self) -> i32 {
        self.y.saturating_add(to_i32(self.h / 2))
    }
}

fn to_i32(v: u32) -> i32 {
    i32::try_from(v).unwrap_or(i32::MAX)
}

/// A logical size scaled to physical pixels for a monitor's scale factor (1.0, 1.25, 1.5, 2.0).
pub fn physical(logical: (f64, f64), scale: f64) -> (u32, u32) {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let px = |v: f64| {
        let r = (v * scale).round();
        if r <= 0.0 {
            0
        } else if r >= f64::from(u32::MAX) {
            u32::MAX
        } else {
            // In range and whole after the checks above.
            r as u32
        }
    };
    (px(logical.0), px(logical.1))
}

/// Keep `start..start+len` inside `lo..hi`, preferring the low edge if it cannot fit.
fn clamp_span(start: i32, len: u32, lo: i32, hi: i32) -> i32 {
    let max = hi.saturating_sub(to_i32(len));
    start.min(max).max(lo)
}

/// Bottom centre of the work area, `margin` above its bottom edge (so above the taskbar).
pub fn bottom_centre(work: Rect, size: (u32, u32), margin: u32) -> (i32, i32) {
    let x = work.centre_x().saturating_sub(to_i32(size.0 / 2));
    let y = work
        .bottom()
        .saturating_sub(to_i32(size.1))
        .saturating_sub(to_i32(margin));
    (
        clamp_span(x, size.0, work.x, work.right()),
        clamp_span(y, size.1, work.y, work.bottom()),
    )
}

/// Centred across the work area, its top a fraction of the way down (the summon bar).
pub fn upper_centre(work: Rect, size: (u32, u32), fraction_down: f64) -> (i32, i32) {
    let x = work.centre_x().saturating_sub(to_i32(size.0 / 2));
    let fraction = fraction_down.clamp(0.0, 1.0);
    let y = work
        .y
        .saturating_add(to_i32(physical((f64::from(work.h) * fraction, 0.0), 1.0).0));
    (
        clamp_span(x, size.0, work.x, work.right()),
        clamp_span(y, size.1, work.y, work.bottom()),
    )
}

/// Which edge of the monitor the taskbar sits on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edge {
    Bottom,
    Top,
    Left,
    Right,
}

/// The taskbar's edge: where the work area is shorter than the monitor. With an auto-hiding
/// taskbar the two match, so fall back to the monitor edge nearest the tray icon.
pub fn taskbar_edge(monitor: Rect, work: Rect, icon: Rect) -> Edge {
    if work.bottom() < monitor.bottom() {
        return Edge::Bottom;
    }
    if work.y > monitor.y {
        return Edge::Top;
    }
    if work.x > monitor.x {
        return Edge::Left;
    }
    if work.right() < monitor.right() {
        return Edge::Right;
    }
    let (cx, cy) = (icon.centre_x(), icon.centre_y());
    let distances = [
        (monitor.bottom().saturating_sub(cy), Edge::Bottom),
        (cy.saturating_sub(monitor.y), Edge::Top),
        (cx.saturating_sub(monitor.x), Edge::Left),
        (monitor.right().saturating_sub(cx), Edge::Right),
    ];
    distances
        .iter()
        .min_by_key(|(d, _)| *d)
        .map_or(Edge::Bottom, |(_, e)| *e)
}

/// Where the tray flyout goes: against the taskbar, centred on the tray icon, `margin` clear of
/// the taskbar, and never outside the work area. This is the positioner plugin's
/// `TrayBottomCenter`/`TrayCenter` choice made for whichever edge the taskbar is on.
pub fn beside_tray(
    icon: Rect,
    monitor: Rect,
    work: Rect,
    size: (u32, u32),
    margin: u32,
) -> (i32, i32) {
    let m = to_i32(margin);
    let (w, h) = (to_i32(size.0), to_i32(size.1));
    let centred_x = icon.centre_x().saturating_sub(w / 2);
    let centred_y = icon.centre_y().saturating_sub(h / 2);
    let auto_hide = work == monitor;
    let (x, y) = match taskbar_edge(monitor, work, icon) {
        Edge::Bottom => {
            let base = if auto_hide { icon.y } else { work.bottom() };
            (centred_x, base.saturating_sub(h).saturating_sub(m))
        }
        Edge::Top => {
            let base = if auto_hide { icon.bottom() } else { work.y };
            (centred_x, base.saturating_add(m))
        }
        Edge::Left => {
            let base = if auto_hide { icon.right() } else { work.x };
            (base.saturating_add(m), centred_y)
        }
        Edge::Right => {
            let base = if auto_hide { icon.x } else { work.right() };
            (base.saturating_sub(w).saturating_sub(m), centred_y)
        }
    };
    let inner = Rect {
        x: work.x.saturating_add(m),
        y: work.y.saturating_add(m),
        w: work.w.saturating_sub(margin.saturating_mul(2)),
        h: work.h.saturating_sub(margin.saturating_mul(2)),
    };
    (
        clamp_span(x, size.0, inner.x, inner.right()),
        clamp_span(y, size.1, inner.y, inner.bottom()),
    )
}

/// A monitor's bounds and work area, with its scale factor.
#[derive(Debug, Clone, Copy)]
pub struct Screen {
    pub bounds: Rect,
    pub work: Rect,
    pub scale: f64,
}

impl From<&tauri::Monitor> for Screen {
    fn from(m: &tauri::Monitor) -> Self {
        let wa = m.work_area();
        Self {
            bounds: Rect {
                x: m.position().x,
                y: m.position().y,
                w: m.size().width,
                h: m.size().height,
            },
            work: Rect {
                x: wa.position.x,
                y: wa.position.y,
                w: wa.size.width,
                h: wa.size.height,
            },
            scale: m.scale_factor(),
        }
    }
}

/// The primary monitor, or failing that the first one.
pub fn primary_screen<R: Runtime>(app: &AppHandle<R>) -> Option<Screen> {
    if let Ok(Some(m)) = app.primary_monitor() {
        return Some(Screen::from(&m));
    }
    app.available_monitors()
        .ok()
        .and_then(|ms| ms.first().map(Screen::from))
}

/// The monitor under a physical point, or the primary one.
pub fn screen_at<R: Runtime>(app: &AppHandle<R>, x: f64, y: f64) -> Option<Screen> {
    match app.monitor_from_point(x, y) {
        Ok(Some(m)) => Some(Screen::from(&m)),
        _ => primary_screen(app),
    }
}

/// Move and size a window in physical pixels. Position first: moving to a monitor with another
/// scale factor makes Windows rescale the window, and the size set after that is the one kept.
pub fn place<R: Runtime>(window: &WebviewWindow<R>, origin: (i32, i32), size: (u32, u32)) {
    let _ = window.set_position(PhysicalPosition::new(origin.0, origin.1));
    let _ = window.set_size(PhysicalSize::new(size.0, size.1));
}

/// What differs between the three surfaces when they are made.
pub struct Spec {
    pub label: &'static str,
    pub route: &'static str,
    pub logical_size: (f64, f64),
    /// The pill must never take focus; the summon bar and flyout need it for their inputs.
    pub focusable: bool,
}

/// Make a surface hidden: frameless, transparent (the page draws its own shape), off the
/// taskbar, above other windows.
pub fn build<R: Runtime>(app: &AppHandle<R>, spec: &Spec) -> tauri::Result<WebviewWindow<R>> {
    let url = WebviewUrl::App(format!("index.html#{}", spec.route).into());
    WebviewWindowBuilder::new(app, spec.label, url)
        .title("Jarvis Desk")
        .inner_size(spec.logical_size.0, spec.logical_size.1)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .focused(false)
        .focusable(spec.focusable)
        .build()
}

/// Show the main window and ask its page to open `path` (a hash route such as `/approvals/7`).
pub fn open_main_at<R: Runtime>(app: &AppHandle<R>, path: &str) {
    window::show_main(app);
    let _ = app.emit_to(
        window::MAIN,
        NAVIGATE,
        Navigate {
            path: path.to_owned(),
        },
    );
}

/// The last voice phase, for the summon bar's hold-to-talk.
#[derive(Debug)]
pub struct CurrentPhase(Mutex<Phase>);

impl Default for CurrentPhase {
    fn default() -> Self {
        Self(Mutex::new(Phase::Idle))
    }
}

impl CurrentPhase {
    pub fn get(&self) -> Phase {
        match self.0.lock() {
            Ok(g) => *g,
            Err(p) => *p.into_inner(),
        }
    }
    fn set(&self, phase: Phase) {
        match self.0.lock() {
            Ok(mut g) => *g = phase,
            Err(p) => *p.into_inner() = phase,
        }
    }
}

/// Read a `voice` event's payload (`"listening"`).
pub fn parse_phase(payload: &str) -> Option<Phase> {
    match serde_json::from_str::<String>(payload).ok()?.as_str() {
        "idle" => Some(Phase::Idle),
        "listening" => Some(Phase::Listening),
        "thinking" => Some(Phase::Thinking),
        "speaking" => Some(Phase::Speaking),
        _ => None,
    }
}

/// Make the three surfaces and follow the voice phase. Called once from `setup`.
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    let pill_phases = pill::start(app);
    if let Err(err) = summon::build(app) {
        eprintln!("summon bar not made: {err}");
    }
    if let Err(err) = crate::flyout::build(app) {
        eprintln!("tray flyout not made: {err}");
    }

    let handle = app.clone();
    app.listen(voice::VOICE, move |event| {
        let Some(phase) = parse_phase(event.payload()) else {
            return;
        };
        handle.state::<CurrentPhase>().set(phase);
        if let Some(tx) = &pill_phases {
            let _ = tx.send(phase);
        }
        summon::on_phase(&handle, phase);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn r(x: i32, y: i32, w: u32, h: u32) -> Rect {
        Rect { x, y, w, h }
    }

    /// 1920 x 1080 at 100 %, taskbar 48 px at the bottom.
    const MON: Rect = r(0, 0, 1920, 1080);
    const WORK: Rect = r(0, 0, 1920, 1032);

    #[test]
    fn physical_size_follows_the_scale_factor() {
        assert_eq!(physical((380.0, 96.0), 1.0), (380, 96));
        assert_eq!(physical((380.0, 96.0), 1.25), (475, 120));
        assert_eq!(physical((380.0, 96.0), 1.5), (570, 144));
        assert_eq!(physical((380.0, 96.0), 2.0), (760, 192));
        assert_eq!(physical((380.0, 96.0), f64::NAN), (380, 96));
        assert_eq!(physical((380.0, 96.0), 0.0), (380, 96));
    }

    #[test]
    fn the_pill_sits_bottom_centre_above_the_taskbar() {
        let size = physical((380.0, 96.0), 1.0);
        assert_eq!(bottom_centre(WORK, size, 24), (770, 1032 - 96 - 24));
    }

    #[test]
    fn the_pill_respects_dpi_and_a_second_monitor_on_the_left() {
        // A 4K monitor at 150 % placed to the left of the primary one, taskbar 72 px.
        let work = r(-3840, 0, 3840, 2088);
        let size = physical((380.0, 96.0), 1.5);
        let margin = physical((24.0, 0.0), 1.5).0;
        let (x, y) = bottom_centre(work, size, margin);
        assert_eq!(size, (570, 144));
        assert_eq!(x, -3840 + (3840 - 570) / 2);
        assert_eq!(y, 2088 - 144 - 36);
    }

    #[test]
    fn a_surface_larger_than_the_work_area_keeps_its_top_left_on_screen() {
        let work = r(100, 50, 300, 80);
        assert_eq!(bottom_centre(work, (380, 96), 24), (100, 50));
    }

    #[test]
    fn the_summon_bar_is_centred_a_fifth_of_the_way_down() {
        assert_eq!(upper_centre(WORK, (680, 420), 0.2), (620, 206));
        // Never pushed below the work area.
        assert_eq!(upper_centre(r(0, 0, 800, 500), (680, 420), 0.9), (60, 80));
    }

    #[test]
    fn the_taskbar_edge_comes_from_the_work_area() {
        let icon = r(1700, 1040, 24, 24);
        assert_eq!(taskbar_edge(MON, WORK, icon), Edge::Bottom);
        assert_eq!(taskbar_edge(MON, r(0, 48, 1920, 1032), icon), Edge::Top);
        assert_eq!(taskbar_edge(MON, r(62, 0, 1858, 1080), icon), Edge::Left);
        assert_eq!(taskbar_edge(MON, r(0, 0, 1858, 1080), icon), Edge::Right);
        // Auto-hide: no difference, so the edge nearest the icon.
        assert_eq!(taskbar_edge(MON, MON, r(1700, 1050, 24, 24)), Edge::Bottom);
        assert_eq!(taskbar_edge(MON, MON, r(1890, 500, 24, 24)), Edge::Right);
    }

    #[test]
    fn the_flyout_sits_above_a_bottom_taskbar_centred_on_the_icon() {
        let icon = r(1500, 1044, 24, 24);
        let (x, y) = beside_tray(icon, MON, WORK, (360, 480), 12);
        assert_eq!(x, 1512 - 180);
        assert_eq!(y, 1032 - 480 - 12);
    }

    #[test]
    fn the_flyout_is_kept_inside_the_work_area_near_the_corner() {
        let icon = r(1880, 1044, 24, 24);
        let (x, _) = beside_tray(icon, MON, WORK, (360, 480), 12);
        assert_eq!(x, 1920 - 360 - 12);
    }

    #[test]
    fn the_flyout_follows_a_top_left_or_right_taskbar() {
        let size = (360, 480);
        let top = r(0, 48, 1920, 1032);
        assert_eq!(beside_tray(r(1500, 12, 24, 24), MON, top, size, 12).1, 60);
        let left = r(62, 0, 1858, 1080);
        assert_eq!(
            beside_tray(r(19, 900, 24, 24), MON, left, size, 12),
            (74, 588)
        );
        let right = r(0, 0, 1858, 1080);
        assert_eq!(
            beside_tray(r(1877, 300, 24, 24), MON, right, size, 12),
            (1858 - 360 - 12, 72)
        );
    }

    #[test]
    fn the_flyout_clears_an_auto_hidden_taskbar_by_the_icon() {
        let icon = r(1500, 1040, 24, 40);
        let (_, y) = beside_tray(icon, MON, MON, (360, 480), 12);
        assert_eq!(y, 1040 - 480 - 12);
    }

    #[test]
    fn phases_parse_from_event_payloads() {
        assert_eq!(parse_phase("\"listening\""), Some(Phase::Listening));
        assert_eq!(parse_phase("\"idle\""), Some(Phase::Idle));
        assert_eq!(parse_phase("\"thinking\""), Some(Phase::Thinking));
        assert_eq!(parse_phase("\"speaking\""), Some(Phase::Speaking));
        assert_eq!(parse_phase("\"dancing\""), None);
        assert_eq!(parse_phase("listening"), None);
    }

    #[test]
    fn navigate_payload_is_a_path() -> Result<(), serde_json::Error> {
        let json = serde_json::to_string(&Navigate {
            path: "/approvals/7".into(),
        })?;
        assert_eq!(json, r#"{"path":"/approvals/7"}"#);
        Ok(())
    }
}
