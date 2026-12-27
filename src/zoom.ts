const ZOOM_KEY = "app_zoom_v1";
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.0;

let currentZoom = (() => {
  try {
    const saved = parseFloat(localStorage.getItem(ZOOM_KEY) || "1");
    if (Number.isFinite(saved)) {
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, saved));
    }
  } catch {
    /* ignore */
  }
  return 1;
})();

function applyZoom(z: number) {
  const next = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) * 100) / 100;
  currentZoom = next;
  document.documentElement.style.zoom = String(next);
  try {
    localStorage.setItem(ZOOM_KEY, String(next));
  } catch {
    /* ignore */
  }
}

applyZoom(currentZoom);

window.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (e.key === "=" || e.key === "+") {
    e.preventDefault();
    applyZoom(currentZoom + 0.1);
  } else if (e.key === "-" || e.key === "_") {
    e.preventDefault();
    applyZoom(currentZoom - 0.1);
  } else if (e.key === "0") {
    e.preventDefault();
    applyZoom(1);
  }
});

window.addEventListener(
  "wheel",
  (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    applyZoom(currentZoom + delta);
  },
  { passive: false }
);
