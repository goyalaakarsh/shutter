use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chrono::Local;
use image::ImageFormat;
use serde::Serialize;
use std::borrow::Cow;
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use xcap::{Monitor, Window};

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowInfo {
    pub id: u32,
    pub title: String,
    pub app_name: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureResult {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SavedItem {
    pub name: String,
    pub path: String,
    pub kind: String, // "image" | "video" | "gif"
    pub size_kb: u64,
    pub modified: u64,
}

pub fn captures_dir() -> PathBuf {
    let base = dirs::picture_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("SnapStudio");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn list_monitors() -> Result<Vec<MonitorInfo>, String> {
    let monitors = Monitor::all().map_err(|e| format!("list monitors: {e}"))?;
    let mut out = Vec::with_capacity(monitors.len());
    for (idx, m) in monitors.into_iter().enumerate() {
        out.push(MonitorInfo {
            index: idx,
            name: m.name().unwrap_or_else(|_| format!("Display {}", idx + 1)),
            width: m.width().unwrap_or(0),
            height: m.height().unwrap_or(0),
            x: m.x().unwrap_or(0),
            y: m.y().unwrap_or(0),
            is_primary: m.is_primary().unwrap_or(idx == 0),
        });
    }
    Ok(out)
}

pub fn list_windows() -> Result<Vec<WindowInfo>, String> {
    let windows = Window::all().map_err(|e| format!("list windows: {e}"))?;
    let mut out = Vec::new();
    for w in windows {
        let title = w.title().unwrap_or_default();
        if title.trim().is_empty() || w.is_minimized().unwrap_or(true) {
            continue;
        }
        let width = w.width().unwrap_or(0);
        let height = w.height().unwrap_or(0);
        if width < 80 || height < 60 {
            continue;
        }
        let app_name = w.app_name().unwrap_or_default();
        if title.contains("Snap Studio") {
            continue;
        }
        out.push(WindowInfo {
            id: w.id().unwrap_or(0),
            title,
            app_name,
            width,
            height,
        });
    }
    Ok(out)
}

pub fn capture_monitor(index: usize) -> Result<CaptureResult, String> {
    let monitors = Monitor::all().map_err(|e| format!("monitors: {e}"))?;
    let m = monitors
        .into_iter()
        .nth(index)
        .ok_or_else(|| format!("Monitor {index} not found"))?;
    let img = m.capture_image().map_err(|e| format!("capture: {e}"))?;
    encode_rgba_to_result(img)
}

pub fn capture_window(window_id: u32) -> Result<CaptureResult, String> {
    let windows = Window::all().map_err(|e| format!("windows: {e}"))?;
    let w = windows
        .into_iter()
        .find(|w| w.id().unwrap_or(0) == window_id)
        .ok_or_else(|| format!("Window {window_id} not found"))?;
    let img = w.capture_image().map_err(|e| format!("capture window: {e}"))?;
    encode_rgba_to_result(img)
}

fn encode_rgba_to_result(img: image::RgbaImage) -> Result<CaptureResult, String> {
    let (width, height) = (img.width(), img.height());
    let mut buf = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut buf, ImageFormat::Png)
        .map_err(|e| format!("png encode: {e}"))?;
    let encoded = B64.encode(buf.into_inner());
    Ok(CaptureResult {
        data_url: format!("data:image/png;base64,{encoded}"),
        width,
        height,
    })
}

pub fn save_data_url_png(data_url: &str) -> Result<String, String> {
    let raw_b64 = data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(data_url);
    let bytes = B64.decode(raw_b64).map_err(|e| format!("base64: {e}"))?;
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    let path = captures_dir().join(format!("snap-{ts}.png"));
    fs::write(&path, bytes).map_err(|e| format!("save png: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn copy_data_url_to_clipboard(data_url: &str) -> Result<(), String> {
    let raw_b64 = data_url
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(data_url);
    let bytes = B64.decode(raw_b64).map_err(|e| format!("base64: {e}"))?;
    let dyn_img = image::load_from_memory(&bytes).map_err(|e| format!("decode png: {e}"))?;
    let rgba = dyn_img.to_rgba8();
    let (w, h) = (rgba.width() as usize, rgba.height() as usize);
    let mut cb = arboard::Clipboard::new().map_err(|e| format!("clipboard: {e}"))?;
    cb.set_image(arboard::ImageData {
        width: w,
        height: h,
        bytes: Cow::Owned(rgba.into_raw()),
    })
    .map_err(|e| format!("set image: {e}"))
}

pub fn list_recent_items() -> Vec<SavedItem> {
    let dir = captures_dir();
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for e in entries.flatten() {
        let p = e.path();
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        let kind = match ext.as_str() {
            "png" | "jpg" | "jpeg" | "webp" => "image",
            "mp4" | "mkv" | "webm" => "video",
            "gif" => "gif",
            _ => continue,
        };
        if let Ok(meta) = e.metadata() {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            items.push(SavedItem {
                name: e.file_name().to_string_lossy().into_owned(),
                path: p.to_string_lossy().into_owned(),
                kind: kind.to_string(),
                size_kb: meta.len() / 1024,
                modified,
            });
        }
    }
    items.sort_by(|a, b| b.modified.cmp(&a.modified));
    items.truncate(30);
    items
}
