//! Jarvis Desk: a small Windows tray app that is a client of Home Assistant's Assist.
//!
//! The shell (card D-1: tray, single instance, start with Windows, hotkey, window, updater), the
//! Home Assistant connection (D-2, `house`), push-to-talk (D-3, `voice`), typed turns (D-4) and
//! the opt-in wake word (D-5, `wake`).

// No console window behind the app in a release build on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod credentials;
mod events;
mod hotkey;
mod house;
mod launch;
mod settings;
mod tls;
mod tray;
mod update;
mod voice;
mod wake;
mod window;

use tauri::WindowEvent;

fn main() {
    if let Err(err) = run() {
        eprintln!("Jarvis Desk stopped: {err}");
        std::process::exit(1);
    }
}

fn run() -> tauri::Result<()> {
    tauri::Builder::default()
        // Must be the first plugin: a second launch hands over to the running one and exits.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::show_main(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![launch::AUTOSTART_FLAG]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(hotkey::on_shortcut)
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Restart after an update on platforms where the installer does not do it (not Windows).
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .manage(update::PendingUpdate::default())
        .manage(events::CurrentStatus::default())
        .manage(hotkey::Registered::default())
        .manage(house::House::default())
        .manage(voice::Voice::default())
        .manage(wake::Wake::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_status,
            commands::send_text,
            commands::app_version,
            commands::hotkey_label,
            commands::check_for_update,
            commands::install_update,
            commands::push_to_talk,
            commands::get_settings,
            commands::save_settings,
            commands::sign_in,
            commands::sign_in_with_token,
            commands::sign_out,
            commands::set_wake_word,
            commands::wake_word_attribution,
        ])
        .setup(|app| {
            tray::build(app.handle())?;
            hotkey::register_default(app.handle());

            // Started by Windows at sign-in: stay in the tray. Otherwise show the window.
            if !launch::started_at_login(std::env::args()) {
                window::show_main(app.handle());
            }

            update::check_in_background(app.handle().clone(), update::Trigger::Startup);

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                house::restart(&handle, None).await;
                wake::start_if_enabled(&handle);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window hides it to the tray; Quit is in the tray menu.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == window::MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
}
