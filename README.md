# Shutter

Fast Windows screenshot, annotation, and MP4/GIF screen recorder built with Tauri v2, Rust, React, and `ffmpeg`.

## Highlights

- **Instant capture**: Captures full monitors or individual windows using `xcap`, copies directly to the clipboard via `arboard`, and saves PNGs locally.
- **Screen recording**: Records to MP4 (`libx264`, `ultrafast`, `yuv420p`) or two-pass GIF (`palettegen` + `paletteuse`) using silent `ffmpeg` (`CREATE_NO_WINDOW`) with graceful stop so MP4 headers finalize cleanly.
- **Recent captures gallery**: Lists recent captures with one-click open and reveal in Explorer.
- **Non-blocking UI**: Capture, clipboard, save, and recording commands run off the main thread via `spawn_blocking`. Bundled offline with `Instrument Sans` and `Geist Mono`.

## Requirements

- Windows 10/11
- `ffmpeg` on `PATH` (for MP4/GIF recording)

## Tech Stack

- **Backend**: Rust, Tauri v2, `xcap`, `image`, `arboard`, `ffmpeg`
- **Frontend**: React, TypeScript, Tailwind CSS v4, Vite

## Build from Source

```powershell
pnpm install
.\node_modules\.bin\vite.cmd build
cd src-tauri
cargo build --release --features tauri/custom-protocol
```

The release binary is output to `src-tauri/target/release/snap-studio.exe` (around 4.5 MB).
