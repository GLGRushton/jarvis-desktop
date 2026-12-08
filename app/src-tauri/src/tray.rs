//! The tray icon and its menu: Open, Start with Windows, Check for updates, Quit.

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};
use tauri_plugin_autostart::ManagerExt;

use crate::{update, window};

const OPEN: &str = "open";
const AUTOSTART: &str = "autostart";
const CHECK_UPDATES: &str = "check-updates";
const QUIT: &str = "quit";

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    // Off unless the person turned it on; the plugin reads the real state from Windows.
    let starts_with_windows = app.autolaunch().is_enabled().unwrap_or(false);

    let open = MenuItem::with_id(app, OPEN, "Open Jarvis Desk", true, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(
        app,
        AUTOSTART,
        "Start with Windows",
        true,
        starts_with_windows,
        None::<&str>,
    )?;
    let check = MenuItem::with_id(app, CHECK_UPDATES, "Check for updates", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT, "Quit", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &autostart, &check, &separator, &quit])?;

    let mut builder = TrayIconBuilder::with_id("jarvis-desk")
        .tooltip("Jarvis Desk")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            OPEN => window::show_main(app),
            AUTOSTART => toggle_autostart(app, &autostart),
            CHECK_UPDATES => update::check_in_background(app.clone(), update::Trigger::Person),
            QUIT => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // A left click opens the flyout (card D-9); the right click shows the menu.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                crate::flyout::on_tray_click(tray.app_handle(), rect);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// Make Windows' start-up entry match the tick, and put the tick back if Windows refused.
fn toggle_autostart<R: Runtime>(app: &AppHandle<R>, item: &CheckMenuItem<R>) {
    let manager = app.autolaunch();
    let currently = manager.is_enabled().unwrap_or(false);
    let wanted = !currently;
    let result = if wanted {
        manager.enable()
    } else {
        manager.disable()
    };
    let now = match result {
        Ok(()) => wanted,
        Err(err) => {
            eprintln!("start with Windows not changed: {err}");
            currently
        }
    };
    let _ = item.set_checked(now);
}
