use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{App, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WindowState {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub x: Option<i32>,
    pub y: Option<i32>,
    #[serde(default)]
    pub maximized: bool,
}

fn state_path(dir: &Path) -> PathBuf {
    dir.join("window.json")
}

fn write_atomic(path: &Path, content: &str) {
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, content).is_ok() {
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        let _ = fs::rename(&tmp, path);
    }
}

impl WindowState {
    fn load(dir: &Path) -> Self {
        let Ok(raw) = fs::read_to_string(state_path(dir)) else {
            return Self::default();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    fn save(&self, dir: &Path) {
        let _ = fs::create_dir_all(dir);
        if let Ok(json) = serde_json::to_string(self) {
            write_atomic(&state_path(dir), &json);
        }
    }
}

fn update_from_window(win: &WebviewWindow, state: &mut WindowState) -> bool {
    if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
        return false;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    let mut changed = state.maximized != maximized;
    state.maximized = maximized;
    if !maximized {
        if let Ok(size) = win.inner_size() {
            if size.width >= 480 && size.height >= 360 {
                if state.width != Some(size.width) || state.height != Some(size.height) {
                    state.width = Some(size.width);
                    state.height = Some(size.height);
                    changed = true;
                }
            }
        }
        if let Ok(pos) = win.outer_position() {
            if pos.x > -4000 && pos.y > -4000 && pos.x < 10000 && pos.y < 10000 {
                if state.x != Some(pos.x) || state.y != Some(pos.y) {
                    state.x = Some(pos.x);
                    state.y = Some(pos.y);
                    changed = true;
                }
            }
        }
    }
    changed
}

pub fn init(app: &App) {
    let Ok(config_dir) = app.path().app_config_dir() else {
        return;
    };
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let ws = WindowState::load(&config_dir);
    if let (Some(w), Some(h)) = (ws.width, ws.height) {
        if w >= 600 && h >= 400 {
            let _ = win.set_size(PhysicalSize::new(w, h));
        }
    }
    if let (Some(x), Some(y)) = (ws.x, ws.y) {
        if x > -4000 && y > -4000 && x < 10000 && y < 10000 {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    if ws.maximized {
        let _ = win.maximize();
    }
    let state = Arc::new(Mutex::new(ws));
    let win_for_evt = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { .. } => {
            if let Ok(mut guard) = state.lock() {
                update_from_window(&win_for_evt, &mut guard);
                guard.save(&config_dir);
            }
        }
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
            if let Ok(mut guard) = state.lock() {
                let prev_max = guard.maximized;
                if update_from_window(&win_for_evt, &mut guard) && guard.maximized != prev_max {
                    guard.save(&config_dir);
                }
            }
        }
        _ => {}
    });
}
