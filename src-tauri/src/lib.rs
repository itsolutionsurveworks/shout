use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
#[cfg(not(debug_assertions))]
use tauri_plugin_autostart::ManagerExt;

// Passed by the Windows startup entry so the app starts quietly in the tray.
const HIDDEN_ARG: &str = "--hidden";
// The window shows by then even if the page never says it is ready, so it can't stay invisible.
const SHOW_ANYWAY: Duration = Duration::from_secs(4);

// The window starts hidden, so it never appears blank or changes size in front of the user.
#[derive(Default)]
struct Revealed(AtomicBool);

// Shows the window once per run, unless the app was started quietly.
fn reveal(app: &tauri::AppHandle) {
    if std::env::args().any(|a| a == HIDDEN_ARG) || app.state::<Revealed>().0.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// The page has its first screen ready.
#[tauri::command]
fn app_ready(app: tauri::AppHandle) {
    reveal(&app);
}

// "Remember me": the password goes into Windows Credential Manager, under "Shout" and the username
// (src/lib/remember.ts). Windows keeps it encrypted for this Windows account.
fn login_entry(username: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("Shout", username).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_login(username: String, password: String) -> Result<(), String> {
    login_entry(&username)?.set_password(&password).map_err(|e| e.to_string())
}

// Nothing saved, and a store that can't be read, both mean: type it.
#[tauri::command]
fn read_login(username: String) -> Option<String> {
    login_entry(&username).ok()?.get_password().ok()
}

#[tauri::command]
fn forget_login(username: String) -> Result<(), String> {
    match login_entry(&username)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        // Tells the page the app was opened on purpose (tray, or a second launch), so a
        // downloaded update can install now. Clicking a window that is already open does not emit this.
        let _ = w.emit("app-opened", ());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Only one instance per machine; a second launch just surfaces the first.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Opens Stripe's pages in the default browser (which addresses: capabilities/default.json).
        // Its catching of link clicks is off: links are opened from code only.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![HIDDEN_ARG]),
        ))
        .manage(Revealed::default())
        .invoke_handler(tauri::generate_handler![app_ready, save_login, read_login, forget_login])
        .setup(|app| {
            // Start with Windows sign-in so the app is already listening when the PC is on.
            // Re-enabled on every launch so the startup entry follows the installed location.
            // Skipped in debug builds so `tauri dev` doesn't register a dev binary.
            #[cfg(not(debug_assertions))]
            {
                let _ = app.autolaunch().enable();
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(SHOW_ANYWAY);
                reveal(&handle);
            });
            let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        // Closing the window hides it to the tray instead of exiting,
        // so the realtime subscription keeps running.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Office Shout");
}
