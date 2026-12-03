import { byId } from "./view.js";
export const liveCameraAvailable = !!navigator.mediaDevices?.getUserMedia;
export const cameraHelp = window.isSecureContext
  ? "Live camera access is unavailable in this browser."
  : "Live video needs HTTPS on this phone. Use the demo camera to try recording.";
export let stream, demoTimer;
function demoStream() {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  function draw() {
    ctx.fillStyle = "#163c32";
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = "#daecae";
    ctx.font = "bold 64px Segoe UI";
    ctx.fillText("Demo camera", 80, 280);
    ctx.fillStyle = "white";
    ctx.font = "32px Segoe UI";
    ctx.fillText("Simulated packing footage", 80, 350);
    ctx.fillText(new Date().toLocaleTimeString(), 80, 440);
  }
  draw();
  const feed = canvas.captureStream(10);
  demoTimer = setInterval(draw, 100);
  return feed;
}
export async function cameraOptions(chosen = "") {
  const devices = navigator.mediaDevices
    ? (await navigator.mediaDevices.enumerateDevices()).filter(
        (x) => x.kind === "videoinput" && x.deviceId,
      )
    : [];
  byId("cameraSelect").replaceChildren(
    new Option("Default camera", ""),
    ...devices.map(
      (d, i) => new Option(d.label || "Camera " + (i + 1), d.deviceId),
    ),
    new Option("Demo camera", "demo"),
  );
  byId("cameraSelect").value = chosen;
}
export async function openCamera(id, onDisconnect) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  clearInterval(demoTimer);
  demoTimer = null;
  stream = null;
  byId("placeholder").hidden = false;
  if (id !== "demo" && !liveCameraAvailable) throw Error(cameraHelp);
  const next =
    id === "demo"
      ? demoStream()
      : await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            ...(id ? { deviceId: { exact: id } } : {}),
          },
        });
  stream = next;
  byId("preview").srcObject = stream;
  await byId("preview").play();
  const track = stream.getVideoTracks()[0];
  track.onended = () => {
    stream = null;
    byId("placeholder").hidden = false;
    onDisconnect();
  };
  byId("placeholder").hidden = true;
  await cameraOptions(
    id === "demo" ? "demo" : track.getSettings().deviceId || "",
  );
}
