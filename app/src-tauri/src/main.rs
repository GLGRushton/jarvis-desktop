//! Jarvis Desk: a small Windows tray app that is a client of Home Assistant's Assist.
//!
//! The shell (card D-1: tray, single instance, start with Windows, hotkey, window, updater), the
//! Home Assistant connection (D-2, `house`), push-to-talk (D-3, `voice`), typed turns (D-4) and
//! the opt-in wake word (D-5, `wake`), and the surfaces of D-9: the pill, the summon bar, the
//! tray flyout, toasts and the main window's frame (`surfaces`, `pill`, `summon`, `flyout`,
//! `toast`, `frame`), with mute, do not disturb and quit (`surface_cmds`), and This PC (D-11,
//! `this_pc`): the four actions Jarvis may take here.

// No console window behind the app in a release build on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod core_data;
mod credentials;
mod events;
mod flyout;
mod frame;
mod hotkey;
mod house;
mod launch;
mod pill;
mod settings;
mod summon;
mod surface_cmds;
mod surfaces;
mod this_pc;
mod tls;
mod toast;
mod tray;
mod update;
mod voice;
mod wake;
#[cfg(windows)]
mod win32;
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
        .manage(core_data::CoreData::default())
        .manage(voice::Voice::default())
        .manage(wake::Wake::default())
        .manage(surfaces::CurrentPhase::default())
        .manage(summon::HoldState::default())
        .manage(flyout::ToggleState::default())
        .manage(toast::Toasts::default())
        .manage(frame::Material::default())
        .manage(surface_cmds::QuietState::default())
        .manage(this_pc::ThisPc::default())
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
            commands::core_get,
            commands::core_act,
            commands::core_image,
            commands::open_house_page,
            hotkey::get_hotkeys,
            hotkey::set_hotkeys,
            summon::talk_hold,
            summon::summon_hide,
            summon::open_main_at,
            flyout::flyout_hide,
            frame::window_material,
            frame::window_minimise,
            frame::window_toggle_maximise,
            frame::window_close,
            toast::toast_test,
            surface_cmds::get_quiet,
            surface_cmds::set_muted,
            surface_cmds::set_do_not_disturb,
            surface_cmds::quit,
            this_pc::this_pc_get,
            this_pc::this_pc_set,
            this_pc::this_pc_pick_app,
            this_pc::this_pc_add_app,
            this_pc::this_pc_remove_app,
            this_pc::this_pc_set_name,
        ])
        .setup(|app| {
            // Before anything that listens or shows: mute and do not disturb survive a restart.
            surface_cmds::load_saved(app.handle());
            frame::apply(app.handle());
            surfaces::start(app.handle());
            tray::build(app.handle())?;
            hotkey::register_saved(app.handle());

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
            // This PC (card D-11): idle until the person switches an action on.
            this_pc::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Closing the window hides it to the tray; Quit is in the tray menu.
            WindowEvent::CloseRequested { api, .. } if window.label() == window::MAIN => {
                api.prevent_close();
                let _ = window.hide();
            }
            // The summon bar and the flyout are light-dismiss: they go when focus leaves.
            WindowEvent::Focused(false) => match window.label() {
                surfaces::SUMMON => summon::on_blur(window),
                surfaces::FLYOUT => flyout::on_blur(window),
                _ => {}
            },
            _ => {}
        })
        .run(tauri::generate_context!())
}
