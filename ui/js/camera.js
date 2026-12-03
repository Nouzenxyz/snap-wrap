import { byId } from "./view.js";
export const liveCameraAvailable = !!navigator.mediaDevices?.getUserMedia;
export const cameraHelp = window.isSecureContext
  ? "Live camera access is unavailable in this browser."
  : "Live video needs HTTPS on this phone. Open the Windows station to use a connected camera.";
export let stream;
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
  );
  byId("cameraSelect").value = chosen;
}
export async function openCamera(id, onDisconnect) {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  byId("placeholder").hidden = false;
  if (!liveCameraAvailable) throw Error(cameraHelp);
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      ...(id ? { deviceId: { exact: id } } : {}),
    },
  });
  byId("preview").srcObject = stream;
  await byId("preview").play();
  const track = stream.getVideoTracks()[0];
  track.onended = () => {
    stream = null;
    byId("placeholder").hidden = false;
    onDisconnect();
  };
  byId("placeholder").hidden = true;
  await cameraOptions(track.getSettings().deviceId || "");
}
