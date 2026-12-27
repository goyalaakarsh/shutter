mod capture;
mod recorder;
mod window_state;

use capture::{CaptureResult, MonitorInfo, SavedItem, WindowInfo};
use recorder::{silent_cmd, RecordStatus, RecorderState};
use tauri::State;

async fn bg<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("worker error: {e}"))
}

async fn bg_res<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("worker error: {e}"))?
}

#[tauri::command]
async fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    bg_res(capture::list_monitors).await
}

#[tauri::command]
async fn list_windows() -> Result<Vec<WindowInfo>, String> {
    bg_res(capture::list_windows).await
}

#[tauri::command]
async fn capture_monitor(index: usize) -> Result<CaptureResult, String> {
    bg_res(move || capture::capture_monitor(index)).await
}

#[tauri::command]
async fn capture_window(window_id: u32) -> Result<CaptureResult, String> {
    bg_res(move || capture::capture_window(window_id)).await
}

#[tauri::command]
async fn save_png(data_url: String) -> Result<String, String> {
    bg_res(move || capture::save_data_url_png(&data_url)).await
}

#[tauri::command]
async fn copy_image(data_url: String) -> Result<(), String> {
    bg_res(move || capture::copy_data_url_to_clipboard(&data_url)).await
}

#[tauri::command]
async fn list_recent() -> Result<Vec<SavedItem>, String> {
    bg(capture::list_recent_items).await
}

#[tauri::command]
async fn get_captures_dir() -> Result<String, String> {
    bg(|| capture::captures_dir().to_string_lossy().into_owned()).await
}

#[tauri::command]
async fn open_path(path: String) -> Result<(), String> {
    bg_res(move || {
        silent_cmd("rundll32")
            .args(["url.dll,FileProtocolHandler", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
}

#[tauri::command]
async fn reveal_in_explorer(path: String) -> Result<(), String> {
    bg_res(move || {
        silent_cmd("explorer")
            .args(["/select,", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
}

#[tauri::command]
fn record_status(state: State<'_, RecorderState>) -> RecordStatus {
    state.status()
}

#[tauri::command]
async fn record_start(
    state: State<'_, RecorderState>,
    format: String,
    fps: u32,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    full_screen: bool,
) -> Result<String, String> {
    state.start(&format, fps, x, y, width, height, full_screen)
}

#[tauri::command]
async fn record_stop(state: State<'_, RecorderState>) -> Result<String, String> {
    state.stop()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            window_state::init(app);
            Ok(())
        })
        .manage(RecorderState::new())
        .invoke_handler(tauri::generate_handler![
            list_monitors,
            list_windows,
            capture_monitor,
            capture_window,
            save_png,
            copy_image,
            list_recent,
            get_captures_dir,
            open_path,
            reveal_in_explorer,
            record_status,
            record_start,
            record_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running Snap Studio");
}
