use crate::capture::captures_dir;
use chrono::Local;
use serde::Serialize;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Instant;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn silent_cmd(prog: &str) -> Command {
    let mut c = Command::new(prog);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordStatus {
    pub active: bool,
    pub format: String,
    pub output_path: String,
    pub elapsed_secs: u64,
}

struct ActiveRec {
    child: Child,
    format: String,
    output_path: PathBuf,
    raw_mp4_path: PathBuf,
    started: Instant,
}

pub struct RecorderState(Mutex<Option<ActiveRec>>);

impl RecorderState {
    pub fn new() -> Self {
        Self(Mutex::new(None))
    }

    pub fn status(&self) -> RecordStatus {
        let guard = self.0.lock().ok();
        if let Some(Some(rec)) = guard.as_deref() {
            RecordStatus {
                active: true,
                format: rec.format.clone(),
                output_path: rec.output_path.to_string_lossy().into_owned(),
                elapsed_secs: rec.started.elapsed().as_secs(),
            }
        } else {
            RecordStatus {
                active: false,
                format: String::new(),
                output_path: String::new(),
                elapsed_secs: 0,
            }
        }
    }

    pub fn start(
        &self,
        format: &str,
        fps: u32,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        full_screen: bool,
    ) -> Result<String, String> {
        let mut guard = self.0.lock().map_err(|_| "lock poisoned".to_string())?;
        if guard.is_some() {
            return Err("Recording already in progress".into());
        }

        let ts = Local::now().format("%Y%m%d-%H%M%S");
        let dir = captures_dir();
        let fmt = if format.eq_ignore_ascii_case("gif") {
            "gif"
        } else {
            "mp4"
        };
        let raw_mp4_path = dir.join(format!("rec-{ts}.mp4"));
        let output_path = if fmt == "gif" {
            dir.join(format!("rec-{ts}.gif"))
        } else {
            raw_mp4_path.clone()
        };

        let mut cmd = silent_cmd("ffmpeg");
        cmd.args(["-y", "-f", "gdigrab", "-framerate", &fps.clamp(5, 60).to_string()]);
        if !full_screen && width >= 64 && height >= 64 {
            // libx264 requires even dimensions
            let ew = (width / 2) * 2;
            let eh = (height / 2) * 2;
            cmd.args([
                "-offset_x",
                &x.to_string(),
                "-offset_y",
                &y.to_string(),
                "-video_size",
                &format!("{ew}x{eh}"),
            ]);
        }
        cmd.args([
            "-i",
            "desktop",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        ]);
        cmd.arg(&raw_mp4_path);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start ffmpeg (is it installed?): {e}"))?;

        *guard = Some(ActiveRec {
            child,
            format: fmt.to_string(),
            output_path: output_path.clone(),
            raw_mp4_path,
            started: Instant::now(),
        });

        Ok(output_path.to_string_lossy().into_owned())
    }

    pub fn stop(&self) -> Result<String, String> {
        let rec_opt = {
            let mut guard = self.0.lock().map_err(|_| "lock poisoned".to_string())?;
            guard.take()
        };
        let Some(mut rec) = rec_opt else {
            return Err("No active recording".into());
        };

        // Graceful stop so ffmpeg flushes MP4 MOOV header properly
        if let Some(mut stdin) = rec.child.stdin.take() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }
        let _ = rec.child.wait();

        if rec.format == "gif" && rec.raw_mp4_path.exists() {
            let gif_filter =
                "fps=15,scale=min(1280\\,iw):-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse";
            let status = silent_cmd("ffmpeg")
                .args(["-y", "-i"])
                .arg(&rec.raw_mp4_path)
                .args(["-vf", gif_filter, "-loop", "0"])
                .arg(&rec.output_path)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|e| format!("GIF encode failed: {e}"))?;
            if status.success() {
                let _ = std::fs::remove_file(&rec.raw_mp4_path);
            } else {
                return Err("GIF conversion failed (MP4 kept)".into());
            }
        }

        Ok(rec.output_path.to_string_lossy().into_owned())
    }
}
