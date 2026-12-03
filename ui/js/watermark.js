import { byId } from "./view.js";
let watermarkTimer, watermarkStream;
const logo = new Image();
logo.src = "./snap-wrap.png";

function drawEvidence(canvas, source, tracking, capturedAt) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width,
    h = canvas.height;
  ctx.drawImage(source, 0, 0, w, h);
  const size = Math.max(12, Math.round(h / 43));
  const pad = Math.max(4, Math.round(size * 0.45));
  const footer = size * 2 + pad * 3;
  ctx.fillStyle = "rgba(8,24,38,.82)";
  ctx.fillRect(0, h - footer, w, footer);
  ctx.textBaseline = "top";
  ctx.font = "bold " + size + "px Segoe UI, sans-serif";
  ctx.fillStyle = "#baf5eb";
  ctx.fillText(
    "Snap Wrap",
    pad,
    h - footer + pad,
    w - pad * 2,
  );
  ctx.fillStyle = "white";
  ctx.font = size + "px Segoe UI, sans-serif";
  ctx.fillText(
    [tracking, capturedAt.toLocaleString()].filter(Boolean).join("  ·  "),
    pad,
    h - size - pad,
    w - pad * 2,
  );
}
export function releaseWatermark() {
  clearInterval(watermarkTimer);
  watermarkStream?.getTracks().forEach((track) => track.stop());
  watermarkStream = null;
}
export async function watermarkedStream() {
  await logo.decode();
  const canvas = document.createElement("canvas");
  canvas.width = byId("preview").videoWidth;
  canvas.height = byId("preview").videoHeight;
  if (!canvas.width || !canvas.height)
    throw Error("Wait for the camera preview and try again.");
  const ctx = canvas.getContext("2d");
  const side = Math.max(1, Math.round(Math.min(canvas.height, canvas.width) * 0.085));
  const inset = Math.round(side * 0.24);
  const draw = () => {
    ctx.drawImage(byId("preview"), 0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.drawImage(logo, canvas.width - side - inset, canvas.height - side - inset, side, side);
    ctx.restore();
  };
  draw();
  watermarkStream = canvas.captureStream(25);
  watermarkTimer = setInterval(draw, 40);
  return watermarkStream;
}

export function captureFrame() {
  const preview = byId("preview");
  const canvas = document.createElement("canvas");
  if (!preview.videoWidth || preview.readyState < 2)
    throw Error("No camera frame available.");
  canvas.width = preview.videoWidth;
  canvas.height = preview.videoHeight;
  canvas.getContext("2d").drawImage(preview, 0, 0);
  return { canvas, capturedAt: new Date() };
}

export async function encodePhoto(frame, tracking) {
  const canvas = document.createElement("canvas");
  canvas.width = frame.canvas.width;
  canvas.height = frame.canvas.height;
  drawEvidence(canvas, frame.canvas, tracking, frame.capturedAt);
  return canvasBlob(canvas, "image/jpeg");
}

export async function canvasBlob(canvas, type) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.94));
  if (!blob) throw Error("Unable to capture frame.");
  return blob;
}
