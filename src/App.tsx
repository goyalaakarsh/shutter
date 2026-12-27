import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Camera,
  Copy,
  Crop,
  EyeOff,
  Film,
  FolderOpen,
  Highlighter,
  Images,
  Monitor,
  Pen,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
  Video,
  X,
} from "lucide-react";

type Mode = "studio" | "record" | "gallery";
type Tool = "arrow" | "rect" | "highlight" | "blur" | "pen" | "step" | "text" | "crop";

interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  is_primary: boolean;
}

interface WindowInfo {
  id: number;
  title: string;
  app_name: string;
  width: number;
  height: number;
}

interface SavedItem {
  name: string;
  path: string;
  kind: string;
  size_kb: number;
  modified: number;
}

interface RecordStatus {
  active: boolean;
  format: string;
  output_path: string;
  elapsed_secs: number;
}

interface Shape {
  tool: Tool;
  color: string;
  size: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  points?: { x: number; y: number }[];
  text?: string;
  step?: number;
}

const COLORS = ["#8b5cf6", "#f43f5e", "#f59e0b", "#38bdf8", "#05a864", "#ffffff"];

const BG_PRESETS: { id: string; label: string; css: string; stops: [string, string] | null }[] = [
  { id: "none", label: "None", css: "transparent", stops: null },
  { id: "violet", label: "Violet", css: "linear-gradient(135deg,#4c1d95,#0f100f)", stops: ["#4c1d95", "#0f100f"] },
  { id: "obsidian", label: "Obsidian", css: "linear-gradient(135deg,#1d1d20,#0e0e10)", stops: ["#1d1d20", "#0e0e10"] },
  { id: "cobalt", label: "Cobalt Noir", css: "linear-gradient(135deg,#2563eb,#0c0d11)", stops: ["#2563eb", "#0c0d11"] },
  { id: "warm", label: "Warm Studio", css: "linear-gradient(135deg,#6d4c3d,#111011)", stops: ["#6d4c3d", "#111011"] },
  { id: "emerald", label: "Emerald", css: "linear-gradient(135deg,#063b27,#0f100f)", stops: ["#063b27", "#0f100f"] },
  { id: "sunset", label: "Sunset", css: "linear-gradient(135deg,#f43f5e,#f59e0b)", stops: ["#f43f5e", "#f59e0b"] },
  { id: "nordic", label: "Nordic Fog", css: "linear-gradient(135deg,#e5e5ea,#c8c8d0)", stops: ["#e5e5ea", "#c8c8d0"] },
  { id: "sandstone", label: "Sandstone", css: "linear-gradient(135deg,#d8d3cc,#a8a299)", stops: ["#d8d3cc", "#a8a299"] },
];

type FrameStyle = "none" | "mac-dark" | "mac-light";
type AspectPreset = "auto" | "16:9" | "4:3" | "1:1";

export default function App() {
  const [mode, setMode] = useState<Mode>("studio");
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [windows, setWindows] = useState<WindowInfo[]>([]);
  const [showWindowPicker, setShowWindowPicker] = useState(false);
  const [recent, setRecent] = useState<SavedItem[]>([]);
  const [capturesDir, setCapturesDir] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  // Canvas & annotation state
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState(COLORS[0]);
  const [strokeSize, setStrokeSize] = useState(4);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [stepNum, setStepNum] = useState(1);

  // CleanShot & Mockup framing options
  const [padding, setPadding] = useState(32);
  const [radius, setRadius] = useState(14);
  const [shadow, setShadow] = useState(true);
  const [bgId, setBgId] = useState("violet");
  const [frameStyle, setFrameStyle] = useState<FrameStyle>("mac-dark");
  const [aspectPreset, setAspectPreset] = useState<AspectPreset>("auto");

  // Recorder state
  const [recFormat, setRecFormat] = useState<"mp4" | "gif">("mp4");
  const [recFps, setRecFps] = useState(30);
  const [recFull, setRecFull] = useState(true);
  const [recX, setRecX] = useState(0);
  const [recY, setRecY] = useState(0);
  const [recW, setRecW] = useState(1280);
  const [recH, setRecH] = useState(720);
  const [recStatus, setRecStatus] = useState<RecordStatus>({
    active: false,
    format: "",
    output_path: "",
    elapsed_secs: 0,
  });

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 3500);
  };

  const refreshRecent = useCallback(async () => {
    try {
      const [items, dir] = await Promise.all([
        invoke<SavedItem[]>("list_recent"),
        invoke<string>("get_captures_dir"),
      ]);
      setRecent(items);
      setCapturesDir(dir);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    invoke<MonitorInfo[]>("list_monitors").then(setMonitors).catch(() => {});
    refreshRecent();
  }, [refreshRecent]);

  // Poll live recording elapsed time
  useEffect(() => {
    if (!recStatus.active) return;
    const t = setInterval(() => {
      invoke<RecordStatus>("record_status").then(setRecStatus).catch(() => {});
    }, 500);
    return () => clearInterval(t);
  }, [recStatus.active]);

  // Render composed screenshot + background frame + optional macOS chrome + annotations to canvas
  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const bg = BG_PRESETS.find((b) => b.id === bgId) ?? BG_PRESETS[0];
    const pad = bg.stops ? padding : 0;
    const chromeH = bg.stops && frameStyle !== "none" ? 36 : 0;

    const frameW = img.naturalWidth;
    const frameH = img.naturalHeight + chromeH;
    let cw = frameW + pad * 2;
    let ch = frameH + pad * 2;

    if (bg.stops && aspectPreset !== "auto") {
      const targetRatio =
        aspectPreset === "16:9" ? 16 / 9 : aspectPreset === "4:3" ? 4 / 3 : 1;
      if (cw / ch < targetRatio) {
        cw = Math.round(ch * targetRatio);
      } else {
        ch = Math.round(cw / targetRatio);
      }
    }

    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, cw, ch);

    const frameX = Math.round((cw - frameW) / 2);
    const frameY = Math.round((ch - frameH) / 2);

    // Background gradient
    if (bg.stops) {
      const grad = ctx.createLinearGradient(0, 0, cw, ch);
      grad.addColorStop(0, bg.stops[0]);
      grad.addColorStop(1, bg.stops[1]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);
    }

    // Shadow + rounded window frame
    ctx.save();
    if (bg.stops && shadow) {
      ctx.shadowColor = "rgba(0,0,0,0.55)";
      ctx.shadowBlur = 36;
      ctx.shadowOffsetY = 16;
    }
    const r = bg.stops ? radius : 0;
    roundRectPath(ctx, frameX, frameY, frameW, frameH, r);
    ctx.fillStyle = frameStyle === "mac-light" ? "#f4f4f6" : "#18181b";
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, frameX, frameY, frameW, frameH, r);
    ctx.clip();

    // Optional macOS window chrome header
    if (chromeH > 0) {
      ctx.fillStyle = frameStyle === "mac-light" ? "#ececef" : "#222326";
      ctx.fillRect(frameX, frameY, frameW, chromeH);
      const dots = ["#ff5f57", "#febc2e", "#28c840"];
      dots.forEach((c, i) => {
        ctx.beginPath();
        ctx.arc(frameX + 18 + i * 20, frameY + chromeH / 2, 6, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
    }

    ctx.drawImage(img, frameX, frameY + chromeH);
    ctx.restore();

    // Subtle hairline border around framed window
    if (bg.stops) {
      ctx.save();
      roundRectPath(ctx, frameX, frameY, frameW, frameH, r);
      ctx.strokeStyle = frameStyle === "mac-light" ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Draw annotations
    const all = draft ? [...shapes, draft] : shapes;
    for (const s of all) {
      drawShape(ctx, s, img, frameX);
    }
  }, [shapes, draft, padding, radius, shadow, bgId, frameStyle, aspectPreset]);

  useEffect(() => {
    redraw();
  }, [redraw, imgSrc]);

  const loadDataUrl = (url: string) => {
    const im = new Image();
    im.onload = () => {
      imgRef.current = im;
      setShapes([]);
      setStepNum(1);
      setImgSrc(url);
      setMode("studio");
      setTimeout(redraw, 10);
    };
    im.src = url;
  };

  const handleCaptureMonitor = async (index: number) => {
    try {
      const res = await invoke<{ data_url: string }>("capture_monitor", { index });
      loadDataUrl(res.data_url);
      notify("Captured display!");
    } catch (err) {
      notify(`Capture failed: ${String(err)}`);
    }
  };

  const handleOpenWindowPicker = async () => {
    try {
      const list = await invoke<WindowInfo[]>("list_windows");
      setWindows(list);
      setShowWindowPicker(true);
    } catch (err) {
      notify(`Windows error: ${String(err)}`);
    }
  };

  const toCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const { x, y } = toCanvasCoords(e);
    if (tool === "step") {
      setShapes((prev) => [
        ...prev,
        { tool: "step", color, size: strokeSize, x1: x, y1: y, x2: x, y2: y, step: stepNum },
      ]);
      setStepNum((n) => n + 1);
      return;
    }
    if (tool === "text") {
      const txt = prompt("Annotation text:");
      if (txt?.trim()) {
        setShapes((prev) => [
          ...prev,
          { tool: "text", color, size: strokeSize, x1: x, y1: y, x2: x, y2: y, text: txt.trim() },
        ]);
      }
      return;
    }
    setDraft({
      tool,
      color,
      size: strokeSize,
      x1: x,
      y1: y,
      x2: x,
      y2: y,
      points: tool === "pen" ? [{ x, y }] : undefined,
    });
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!draft || !canvasRef.current) return;
    const { x, y } = toCanvasCoords(e);
    setDraft((d) =>
      d
        ? {
            ...d,
            x2: x,
            y2: y,
            points: d.points ? [...d.points, { x, y }] : undefined,
          }
        : null
    );
  };

  const handlePointerUp = () => {
    if (!draft) return;
    if (draft.tool === "crop") {
      const img = imgRef.current;
      const bg = BG_PRESETS.find((b) => b.id === bgId) ?? BG_PRESETS[0];
      const pad = bg.stops ? padding : 0;
      const sx = Math.max(0, Math.min(draft.x1, draft.x2) - pad);
      const sy = Math.max(0, Math.min(draft.y1, draft.y2) - pad);
      const sw = Math.abs(draft.x2 - draft.x1);
      const sh = Math.abs(draft.y2 - draft.y1);
      if (img && sw > 12 && sh > 12) {
        const tmp = document.createElement("canvas");
        tmp.width = Math.min(sw, img.naturalWidth - sx);
        tmp.height = Math.min(sh, img.naturalHeight - sy);
        const tctx = tmp.getContext("2d")!;
        tctx.drawImage(img, sx, sy, tmp.width, tmp.height, 0, 0, tmp.width, tmp.height);
        loadDataUrl(tmp.toDataURL("image/png"));
        notify("Cropped image!");
      }
      setDraft(null);
      return;
    }
    setShapes((prev) => [...prev, draft]);
    setDraft(null);
  };

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      await invoke("copy_image", { dataUrl: canvas.toDataURL("image/png") });
      notify("Copied annotated screenshot to clipboard!");
    } catch (err) {
      notify(`Copy failed: ${String(err)}`);
    }
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const path = await invoke<string>("save_png", { dataUrl: canvas.toDataURL("image/png") });
      notify(`Saved: ${path}`);
      refreshRecent();
    } catch (err) {
      notify(`Save failed: ${String(err)}`);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        setShapes((prev) => prev.slice(0, -1));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && imgSrc && mode === "studio") {
        handleCopy();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && imgSrc && mode === "studio") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleStartRec = async () => {
    try {
      await invoke<string>("record_start", {
        format: recFormat,
        fps: recFps,
        x: recX,
        y: recY,
        width: recW,
        height: recH,
        fullScreen: recFull,
      });
      const st = await invoke<RecordStatus>("record_status");
      setRecStatus(st);
      notify(`Recording ${recFormat.toUpperCase()} started!`);
    } catch (err) {
      notify(String(err));
    }
  };

  const handleStopRec = async () => {
    try {
      const path = await invoke<string>("record_stop");
      setRecStatus({ active: false, format: "", output_path: "", elapsed_secs: 0 });
      notify(`Saved recording: ${path}`);
      refreshRecent();
    } catch (err) {
      notify(String(err));
    }
  };

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-600/20 text-emerald-400">
            <Camera size={16} />
          </div>
          <span className="text-sm font-semibold">Snap Studio</span>
          {recStatus.active && (
            <button
              onClick={handleStopRec}
              className="flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-semibold text-white animate-pulse"
            >
              ● REC {formatSecs(recStatus.elapsed_secs)} · Stop
            </button>
          )}
        </div>

        <nav className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
          {(
            [
              ["studio", "Capture & Annotate"],
              ["record", "Record MP4 / GIF"],
              ["gallery", `Recent (${recent.length})`],
            ] as [Mode, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                mode === id ? "bg-emerald-600 text-white" : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 text-xs">
          <button
            onClick={() => handleCaptureMonitor(0)}
            className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-medium text-white hover:bg-emerald-500"
          >
            <Monitor size={13} /> Screen
          </button>
          <button
            onClick={handleOpenWindowPicker}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 hover:bg-zinc-800"
          >
            Window
          </button>
          {capturesDir && (
            <button
              onClick={() => invoke("open_path", { path: capturesDir })}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 hover:bg-zinc-800"
              title="Open SnapStudio folder"
            >
              <FolderOpen size={14} />
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {mode === "studio" && (
          <div className="flex h-full w-full">
            {/* Left Tool & Style Rail */}
            <aside className="flex w-60 shrink-0 flex-col gap-4 overflow-y-auto border-r border-zinc-800 bg-zinc-900/50 p-3 text-xs">
              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Tools
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      ["arrow", "Arrow", ArrowUpRight],
                      ["rect", "Rect", Square],
                      ["highlight", "Highlight", Highlighter],
                      ["blur", "Blur", EyeOff],
                      ["pen", "Pen", Pen],
                      ["step", `Step #${stepNum}`, Camera],
                      ["text", "Text", Type],
                      ["crop", "Crop", Crop],
                    ] as [Tool, string, React.FC<{ size?: number }>][]
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      onClick={() => setTool(id)}
                      className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 ${
                        tool === id
                          ? "border-emerald-500/60 bg-emerald-600/20 text-emerald-300"
                          : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                      }`}
                    >
                      <Icon size={12} /> {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Color & Size
                </div>
                <div className="flex items-center gap-1.5">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      onClick={() => setColor(c)}
                      className={`h-6 w-6 rounded-full border-2 ${
                        color === c ? "border-white scale-110" : "border-transparent"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <input
                  type="range"
                  min={2}
                  max={14}
                  value={strokeSize}
                  onChange={(e) => setStrokeSize(Number(e.target.value))}
                  className="mt-2 w-full accent-emerald-500"
                />
              </div>

              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Frame Background
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {BG_PRESETS.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setBgId(b.id)}
                      className={`h-7 rounded-md border ${
                        bgId === b.id ? "border-emerald-400" : "border-zinc-700"
                      }`}
                      style={{
                        background: b.stops ? b.css : "repeating-conic-gradient(#222 0% 25%, #161616 0% 50%) 50% / 10px 10px",
                      }}
                      title={b.label}
                    />
                  ))}
                </div>
                <label className="mt-2 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Padding ({padding}px)</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={80}
                  value={padding}
                  onChange={(e) => setPadding(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <label className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Radius ({radius}px)</span>
                </label>
                <input
                  type="range"
                  min={0}
                  max={28}
                  value={radius}
                  onChange={(e) => setRadius(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-zinc-300">
                  <input
                    type="checkbox"
                    checked={shadow}
                    onChange={(e) => setShadow(e.target.checked)}
                  />
                  Drop shadow
                </label>
                <div className="mt-2.5">
                  <span className="text-[11px] text-zinc-400">Window Frame</span>
                  <div className="mt-1 grid grid-cols-3 gap-1">
                    {(["none", "mac-dark", "mac-light"] as FrameStyle[]).map((f) => (
                      <button
                        key={f}
                        onClick={() => setFrameStyle(f)}
                        className={`rounded border py-1 text-[10px] font-medium transition ${
                          frameStyle === f
                            ? "border-emerald-500 bg-emerald-600/20 text-emerald-300"
                            : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500"
                        }`}
                      >
                        {f === "none" ? "None" : f === "mac-dark" ? "Dark" : "Light"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2.5">
                  <span className="text-[11px] text-zinc-400">Aspect</span>
                  <div className="mt-1 grid grid-cols-4 gap-1">
                    {(["auto", "16:9", "4:3", "1:1"] as AspectPreset[]).map((a) => (
                      <button
                        key={a}
                        onClick={() => setAspectPreset(a)}
                        className={`rounded border py-1 text-[10px] font-medium transition ${
                          aspectPreset === a
                            ? "border-emerald-500 bg-emerald-600/20 text-emerald-300"
                            : "border-zinc-700 bg-zinc-950 text-zinc-400 hover:border-zinc-500"
                        }`}
                      >
                        {a === "auto" ? "Auto" : a}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-auto flex flex-col gap-1.5">
                <div className="flex gap-1.5">
                  <button
                    disabled={shapes.length === 0}
                    onClick={() => setShapes((p) => p.slice(0, -1))}
                    className="flex flex-1 items-center justify-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 py-1.5 disabled:opacity-40"
                  >
                    <Undo2 size={12} /> Undo
                  </button>
                  <button
                    disabled={shapes.length === 0}
                    onClick={() => {
                      setShapes([]);
                      setStepNum(1);
                    }}
                    className="flex flex-1 items-center justify-center gap-1 rounded-md border border-zinc-700 bg-zinc-950 py-1.5 disabled:opacity-40"
                  >
                    <Trash2 size={12} /> Clear
                  </button>
                </div>
                <button
                  disabled={!imgSrc}
                  onClick={handleCopy}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Copy size={13} /> Copy Image
                </button>
                <button
                  disabled={!imgSrc}
                  onClick={handleSave}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 py-2 font-medium hover:bg-zinc-700 disabled:opacity-40"
                >
                  <Save size={13} /> Save PNG
                </button>
              </div>
            </aside>

            {/* Canvas Area */}
            <div className="flex min-w-0 flex-1 items-center justify-center overflow-auto bg-[#0b0c0b] p-6">
              {!imgSrc ? (
                <div className="flex flex-col items-center gap-4 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600/15 text-emerald-400">
                    <Camera size={28} />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold">Capture & Annotate</h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Grab a display or window, frame with studio backdrops &amp; macOS chrome, redact secrets with Blur, and copy in one click.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 text-xs">
                    {monitors.map((m) => (
                      <button
                        key={m.index}
                        onClick={() => handleCaptureMonitor(m.index)}
                        className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-500"
                      >
                        <Monitor size={14} /> {m.name} ({m.width}×{m.height})
                      </button>
                    ))}
                    <button
                      onClick={handleOpenWindowPicker}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 hover:bg-zinc-800"
                    >
                      Pick Window
                    </button>
                  </div>
                </div>
              ) : (
                <canvas
                  ref={canvasRef}
                  onMouseDown={handlePointerDown}
                  onMouseMove={handlePointerMove}
                  onMouseUp={handlePointerUp}
                  onMouseLeave={handlePointerUp}
                  className="max-h-full max-w-full cursor-crosshair rounded shadow-2xl"
                />
              )}
            </div>
          </div>
        )}

        {mode === "record" && (
          <div className="mx-auto flex w-full max-w-xl flex-col justify-center gap-5 p-6">
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
              <div className="mb-4 flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600/20 text-emerald-400">
                  <Video size={18} />
                </div>
                <div>
                  <h2 className="text-base font-semibold">Screen Recorder (MP4 / GIF)</h2>
                  <p className="text-xs text-zinc-400">
                    Powered silently by local <code>ffmpeg</code> — zero console popups, crisp two-pass GIFs.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="mb-1 text-zinc-400">Format</div>
                  <div className="flex gap-1">
                    {(["mp4", "gif"] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => setRecFormat(f)}
                        className={`flex-1 rounded-lg border py-2 font-medium uppercase ${
                          recFormat === f
                            ? "border-emerald-500 bg-emerald-600/20 text-emerald-300"
                            : "border-zinc-700 bg-zinc-950 text-zinc-400"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-zinc-400">Frame Rate</div>
                  <div className="flex gap-1">
                    {[15, 24, 30, 60].map((fps) => (
                      <button
                        key={fps}
                        onClick={() => setRecFps(fps)}
                        className={`flex-1 rounded-lg border py-2 font-medium ${
                          recFps === fps
                            ? "border-emerald-500 bg-emerald-600/20 text-emerald-300"
                            : "border-zinc-700 bg-zinc-950 text-zinc-400"
                        }`}
                      >
                        {fps}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={recFull}
                  onChange={(e) => setRecFull(e.target.checked)}
                />
                Record full desktop
              </label>

              {!recFull && (
                <div className="mt-2 grid grid-cols-4 gap-2 text-xs">
                  <input
                    type="number"
                    value={recX}
                    onChange={(e) => setRecX(Number(e.target.value))}
                    placeholder="X"
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                  />
                  <input
                    type="number"
                    value={recY}
                    onChange={(e) => setRecY(Number(e.target.value))}
                    placeholder="Y"
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                  />
                  <input
                    type="number"
                    value={recW}
                    onChange={(e) => setRecW(Number(e.target.value))}
                    placeholder="W"
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                  />
                  <input
                    type="number"
                    value={recH}
                    onChange={(e) => setRecH(Number(e.target.value))}
                    placeholder="H"
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                  />
                </div>
              )}

              <div className="mt-5">
                {recStatus.active ? (
                  <button
                    onClick={handleStopRec}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 py-3 text-sm font-semibold text-white hover:bg-rose-500"
                  >
                    ● Stop Recording ({formatSecs(recStatus.elapsed_secs)})
                  </button>
                ) : (
                  <button
                    onClick={handleStartRec}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-500"
                  >
                    <Film size={16} /> Start {recFormat.toUpperCase()} Recording
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {mode === "gallery" && (
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 overflow-y-auto p-6">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <Images size={16} className="text-emerald-400" /> Recent Captures & Recordings
              </h2>
              <span className="text-xs text-zinc-500">{capturesDir}</span>
            </div>
            {recent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-xs text-zinc-500">
                No captures yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {recent.map((item) => (
                  <div
                    key={item.path}
                    className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-900/60 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-zinc-100">{item.name}</div>
                      <div className="text-[11px] text-zinc-500">
                        {item.kind.toUpperCase()} · {item.size_kb} KB
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        onClick={() => invoke("open_path", { path: item.path })}
                        className="rounded bg-zinc-800 px-2.5 py-1 hover:bg-zinc-700"
                      >
                        Open
                      </button>
                      <button
                        onClick={() => invoke("reveal_in_explorer", { path: item.path })}
                        className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700"
                      >
                        <FolderOpen size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Window Picker Modal */}
      {showWindowPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setShowWindowPicker(false)}
        >
          <div
            className="flex max-h-[75vh] w-full max-w-lg flex-col rounded-xl border border-zinc-700 bg-zinc-900 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Capture Window</h3>
              <button onClick={() => setShowWindowPicker(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="overflow-y-auto">
              {windows.map((w) => (
                <button
                  key={w.id}
                  onClick={async () => {
                    setShowWindowPicker(false);
                    try {
                      const res = await invoke<{ data_url: string }>("capture_window", {
                        windowId: w.id,
                      });
                      loadDataUrl(res.data_url);
                    } catch (err) {
                      notify(String(err));
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs hover:bg-emerald-600/20"
                >
                  <span className="truncate font-medium">{w.title}</span>
                  <span className="shrink-0 pl-2 text-[10px] text-zinc-500">
                    {w.width}×{w.height}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-100 shadow-lg">
          {toast}
        </div>
      )}

      <footer className="flex shrink-0 items-center justify-end border-t border-zinc-800/80 px-4 py-1 text-[10.5px] text-zinc-500">
        <span>
          Shutter v1.0.0 · Built by{" "}
          <a
            href="https://aakarshgoyal.in"
            onClick={(e) => {
              e.preventDefault();
              invoke("open_path", { path: "https://aakarshgoyal.in" }).catch(() => {});
            }}
            className="cursor-pointer text-zinc-300 underline decoration-zinc-600 underline-offset-2 hover:text-white"
          >
            Aakarsh Goyal
          </a>
        </span>
      </footer>
    </div>
  );
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  s: Shape,
  img: HTMLImageElement,
  pad: number
) {
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (s.tool === "arrow") {
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.stroke();
    const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
    const head = Math.max(12, s.size * 3.2);
    ctx.beginPath();
    ctx.moveTo(s.x2, s.y2);
    ctx.lineTo(
      s.x2 - head * Math.cos(angle - Math.PI / 6),
      s.y2 - head * Math.sin(angle - Math.PI / 6)
    );
    ctx.lineTo(
      s.x2 - head * Math.cos(angle + Math.PI / 6),
      s.y2 - head * Math.sin(angle + Math.PI / 6)
    );
    ctx.closePath();
    ctx.fill();
  } else if (s.tool === "rect") {
    ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  } else if (s.tool === "crop") {
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = "#2cd38c";
    ctx.lineWidth = 2;
    ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  } else if (s.tool === "highlight") {
    ctx.globalAlpha = 0.28;
    ctx.fillRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
  } else if (s.tool === "blur") {
    const bx = Math.min(s.x1, s.x2);
    const by = Math.min(s.y1, s.y2);
    const bw = Math.abs(s.x2 - s.x1);
    const bh = Math.abs(s.y2 - s.y1);
    if (bw > 4 && bh > 4) {
      const tiny = document.createElement("canvas");
      const factor = 12;
      tiny.width = Math.max(1, Math.floor(bw / factor));
      tiny.height = Math.max(1, Math.floor(bh / factor));
      const tctx = tiny.getContext("2d")!;
      tctx.drawImage(img, bx - pad, by - pad, bw, bh, 0, 0, tiny.width, tiny.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tiny, 0, 0, tiny.width, tiny.height, bx, by, bw, bh);
    }
  } else if (s.tool === "pen" && s.points && s.points.length > 1) {
    ctx.beginPath();
    ctx.moveTo(s.points[0].x, s.points[0].y);
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo(s.points[i].x, s.points[i].y);
    }
    ctx.stroke();
  } else if (s.tool === "step") {
    ctx.beginPath();
    ctx.arc(s.x1, s.y1, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 16px 'Instrument Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(s.step ?? 1), s.x1, s.y1);
  } else if (s.tool === "text" && s.text) {
    ctx.font = `600 ${Math.max(18, s.size * 5)}px 'Instrument Sans', sans-serif`;
    ctx.fillText(s.text, s.x1, s.y1);
  }
  ctx.restore();
}

function formatSecs(s: number): string {
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}
