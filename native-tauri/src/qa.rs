//! A test channel for the QA driver (tools/qa/host-tauri.cjs): it evaluates
//! expressions in the page, as the DevTools protocol does for the Windows
//! app. Compiled only with the `qa` feature, which no package is built with.

use serde_json::Value;
use std::{io::{BufRead, BufReader, Write}, net::{TcpListener, TcpStream}, path::PathBuf, sync::Mutex};
use tauri::{Manager, State};

#[derive(Default)]
pub struct Channel(Mutex<Option<TcpStream>>);

pub fn start(app: &tauri::AppHandle) {
    app.manage(Channel::default());
    // Documents reach a macOS app as events; the driver names its file as an argument.
    #[cfg(target_os = "macos")]
    if let Ok(mut documents) = app.state::<Mutex<crate::document::Documents>>().lock() {
        for path in std::env::args_os().skip(1) {
            if !path.to_string_lossy().starts_with('-') { crate::document::queue_open(&mut documents, path.into()); }
        }
    }
    let port = std::env::var("MARKDOWN_VISION_QA_PORT").ok().and_then(|port| port.parse::<u16>().ok());
    let Some(listener) = port.and_then(|port| TcpListener::bind(("127.0.0.1", port)).ok()) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let Ok(reader) = stream.try_clone() else { continue };
            if let Ok(mut current) = app.state::<Channel>().0.lock() { *current = Some(stream); }
            for line in BufReader::new(reader).lines().map_while(Result::ok) {
                let Ok(request) = serde_json::from_str::<Value>(&line) else { continue };
                let (Some(id), Some(expression)) = (request["id"].as_u64(), request["expression"].as_str()) else { continue };
                let script = format!(
                    "(async () => {{ let reply; try {{ reply = {{ value: await ({expression}\n) }}; }} \
                     catch (error) {{ reply = {{ error: String(error?.message || error) }}; }} \
                     window.__TAURI__.core.invoke('qa_reply', {{ reply: JSON.stringify({{ id: {id}, ...reply }}) }}); }})()"
                );
                if let Some(window) = app.get_webview_window("main") { let _ = window.eval(script); }
            }
        }
    });
}

#[tauri::command]
pub fn qa_reply(channel: State<'_, Channel>, reply: String) {
    if let Ok(mut stream) = channel.0.lock() {
        if let Some(stream) = stream.as_mut() { let _ = stream.write_all((reply + "\n").as_bytes()); }
    }
}

/// The path the driver gives in place of a file dialog.
pub fn path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from)
}

/// Adds a line to the app's output.
#[tauri::command]
pub fn qa_note(note: String) { eprintln!("note: {note}"); }

/// Prints the page as it stands to a PDF file.
#[tauri::command]
pub async fn qa_print(window: tauri::WebviewWindow, path: PathBuf) -> Result<(), String> {
    crate::pdf::print::to_file(&window, &path).await
}
