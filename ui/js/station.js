import { request } from "./api.js";
import { renderStation } from "./checklist.js";
import { openPhotoDraft, saveDraftPhoto, discardDraftPhotos } from "./photo-draft.js";
import { byId, item, notice, focusScanner } from "./view.js";
import { photoSummary, reviewSavedParcel } from "./dashboard.js";
import {
  stream,
  demoTimer,
  openCamera,
  cameraOptions,
  liveCameraAvailable,
  cameraHelp,
} from "./camera.js";
import { decodeWaybill, watchWaybills } from "./barcode.js";
import {
  watermarkedStream,
  releaseWatermark,
  captureFrame,
  encodePhoto,
  canvasBlob,
} from "./watermark.js";
const REPEAT_GUARD_MS = 1200;
let current = null;
let recording = null;
let busy = true;
let stationIssue = "";
let capturing = false;
let clock;
let lastStart = 0;
let encoderStartedAt = 0;
let finalScanMs = null;
let scannedWaybill = null;
let sound;
let queue = Promise.resolve();
let failure = "";
let segment = 0;
let images = {};
let draftTracking = "";
const draftPhotos = new Map();

const cameraScanner = watchWaybills(
  byId("preview"),
  () => stream?.active && !busy && !capturing && !stationIssue &&
    !document.hidden && !byId("station").hidden && !byId("photoDialog").open && !byId("termsDialog").open,
  ({ value, isUpc }, scannedAt, frame) => {
    if (current) {
      stopOnMatchingScan(value, scannedAt);
      return;
    }
    const field = byId("scan");
    if ((field.value.trim() && field.value.trim() !== value) ||
        (draftTracking && draftTracking !== value)) return;
    if (/\s|:\/\//.test(value)) {
      notice("Show the outbound tracking barcode or enter the printed number.");
      return;
    }
    field.value = value;
    scannedWaybill = { value, isUpc, frame };
    if (isUpc) {
      notice("Check the printed number for a leading zero, then press Enter.");
      return;
    }
    byId("scanForm").requestSubmit();
  },
  (error) => notice("Camera scan unavailable. " + error.message, true),
);

function showDraftPhoto(photo) {
  const previous = draftPhotos.get(photo.slot);
  if (previous) URL.revokeObjectURL(previous.url);
  const url = URL.createObjectURL(photo.blob);
  draftPhotos.set(photo.slot, { ...photo, url });
  images[photo.slot] = url;
  if (photo.tracking) draftTracking = photo.tracking;
}

async function clearDraft() {
  await discardDraftPhotos();
  for (const photo of draftPhotos.values()) URL.revokeObjectURL(photo.url);
  draftPhotos.clear();
  draftTracking = "";
}

byId("clearPhotos").onclick = async () => {
  if (
    busy ||
    capturing ||
    current ||
    !window.confirm("Discard these unsaved photos?")
  )
    return;
  busy = true;
  refresh();
  try {
    await clearDraft();
    images = {};
    notice("");
  } catch (error) {
    notice("Could not clear photos. " + error.message, true);
  } finally {
    busy = false;
    refresh();
    focusScanner();
  }
};

byId("scanPhoto").onclick = () => byId("waybillFile").click();
byId("waybillFile").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || busy || capturing) return;
  capturing = true;
  refresh();
  const scannedParcel = current;
  const scannedAt = performance.now();
  const src = URL.createObjectURL(file);
  try {
    notice("Reading waybill photo…");
    const { value, isUpc } = await decodeWaybill(src);
    if (scannedParcel) {
      if (current === scannedParcel && !busy)
        stopOnMatchingScan(value, scannedAt);
      return;
    }
    byId("scan").value = value;
    if (isUpc) {
      notice(
        "Code read: " +
          value +
          ". If the printed number is 0" +
          value +
          ", add the first zero in the tracking field before recording.",
      );
    } else {
      notice(
        "Code read: " +
          value +
          ". Check it against the printed tracking number.",
      );
    }
  } catch (error) {
    notice(
      error.message?.includes("Scan tools") ||
        error.message?.includes("tracking field")
        ? error.message
        : "Could not read the code. Take a clear, close photo of just one barcode.",
      true,
    );
  } finally {
    URL.revokeObjectURL(src);
    capturing = false;
    refresh();
  }
};
function tone(hz) {
  if (!sound || sound.state !== "running") return;
  const oscillator = sound.createOscillator(),
    gain = sound.createGain();
  oscillator.frequency.value = hz;
  gain.gain.value = 0.07;
  oscillator.connect(gain);
  gain.connect(sound.destination);
  oscillator.start();
  gain.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + 0.14);
  oscillator.stop(sound.currentTime + 0.15);
}
function refresh(capturedSlot) {
  renderStation({
    capturedSlot,
    cameraActive: !!stream?.active,
    current,
    busy,
    stationIssue,
    capturing,
    draftTracking,
    images,
    takePhoto,
  });
  updateRecordingFeedback();
}

function updateRecordingFeedback() {
  const live = !!current && !busy && recording?.state === "recording";
  byId("recordingFeedback").hidden = !live;
  byId("previewTitle").hidden = live;
  if (!live) return;
  const pastGuard = performance.now() - lastStart >= REPEAT_GUARD_MS;
  byId("manualStop").disabled = capturing || !pastGuard;
  const cue = capturing ? "Recording" :
    cameraScanner.isHeld(current.tracking) ? "Recording · Move waybill away" :
    pastGuard ? "Recording · Show same waybill to save" : "Recording";
  if (byId("scanCue").textContent !== cue) byId("scanCue").textContent = cue;
  byId("recordingTracking").textContent = current.tracking;
}

function camera(id) {
  return openCamera(id, () => {
    if (current) abortCapture("Camera disconnected.");
    else {
      notice("Camera disconnected.", true);
      refresh();
    }
  });
}
async function enableCamera(id) {
  busy = true;
  refresh();
  try {
    await camera(id);
    notice("Camera ready.");
  } catch (e) {
    notice("Could not open camera. " + e.message, true);
  } finally {
    busy = false;
    refresh();
    focusScanner();
  }
}
byId("enable").onclick = () => enableCamera(byId("cameraSelect").value);
byId("demo").onclick = () => enableCamera("demo");
byId("cameraSelect").onchange = () => enableCamera(byId("cameraSelect").value);
function abortCapture(why) {
  failure ||= why;
  if (recording && recording.state !== "inactive") recording.stop();
  busy = true;
  refresh();
}

async function startEncoder(recorder) {
  // A cold Chrome encoder can still have no frames 1.2 s after start() returns.
  // Keep scan-to-stop disabled until Chrome delivers the actual start event.
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      recorder.onstart = resolve;
      recorder.onstop = () => reject(Error(failure || "Recording stopped during start."));
      timeout = setTimeout(() => reject(Error("Video encoder did not start.")), 15000);
      recorder.start(1000);
    });
    if (failure || recorder.state !== "recording")
      throw Error(failure || "Recording stopped during start.");
  } finally {
    clearTimeout(timeout);
    recorder.onstart = null;
  }
}

async function startRecording(tracking) {
  finalScanMs = null;
  if (!stream || stream.getVideoTracks()[0].readyState !== "live")
    await camera();
  if (!window.MediaRecorder)
    throw Error("This browser cannot record video. Open the recorder in Edge.");
  const mime = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm",
  ].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) throw Error("No supported video encoder found.");
  recording = new MediaRecorder(watermarkedStream(tracking), {
    mimeType: mime,
    videoBitsPerSecond: 4000000,
  });
  current = await request("/api/start", {
    tracking,
    po: byId("po").value,
    platform: byId("platform").value,
    demo: !!demoTimer,
    format: mime.includes("mp4") ? "mp4" : "webm",
  });
  const key = current.id;
  segment = 0;
  queue = Promise.resolve();
  failure = "";
  recording.ondataavailable = (e) => {
    if (!e.data.size) return;
    const n = segment++;
    queue = queue
      .then(async () => {
        if (!failure) await request("/api/" + key + "/chunk/" + n, e.data);
      })
      .catch((err) => abortCapture(err.message));
  };
  recording.onerror = (e) =>
    abortCapture(e.error?.message || "Camera recording failed.");
  try {
    const savedImages = {};
    for (const [slot, photo] of draftPhotos) {
      const path = "/api/" + key + "/photo/" + slot;
      let blob = photo.blob;
      if (photo.source) {
        const bitmap = await createImageBitmap(photo.source);
        try {
          blob = await encodePhoto({ canvas: bitmap, capturedAt: photo.capturedAt }, tracking);
        } finally {
          bitmap.close();
        }
      }
      await request(path, blob);
      savedImages[slot] = "/media/" + key + "/" + slot;
    }
    if (failure) throw Error(failure);
    await startEncoder(recording);
    encoderStartedAt = performance.now();
    let stopped = false;
    recording.onstop = () => { stopped = true; };
    if (draftPhotos.size) await clearDraft();
    images = savedImages;
    recording.onstop = finishRecording;
    if (stopped) {
      await finishRecording();
      return;
    }
  } catch (e) {
    recording.onstop = recording.ondataavailable = recording.onerror = null;
    if (recording.state !== "inactive") recording.stop();
    try {
      await queue;
      await request("/api/" + key + "/interrupt", {});
    } finally {
      current = null;
      recording = null;
    }
    throw e;
  }
  lastStart = performance.now();
  cameraScanner.hold(tracking);
  clock = setInterval(() => {
    updateRecordingFeedback();
    const s = Math.floor((performance.now() - lastStart) / 1000);
    byId("timer").textContent =
      String(Math.floor(s / 60)).padStart(2, "0") +
      ":" +
      String(s % 60).padStart(2, "0");
  }, 250);
  tone(740);
  notice("Recording " + tracking + ".");
  busy = false;
  refresh();
  focusScanner();
}
async function finishRecording() {
  busy = true;
  refresh();
  await queue;
  const key = current.id;
  try {
    if (failure) throw Error(failure);
    const saved = await request("/api/" + key + "/finish", { finalScanMs });
    notice("Video saved for " + saved.tracking + " · " + photoSummary(saved));
    const review = item("button", "Review last parcel");
    review.type = "button";
    review.onclick = () => {
      if (!current && !busy && !capturing) reviewSavedParcel(saved);
    };
    byId("message").append(review);
    tone(490);
  } catch (e) {
    await request("/api/" + key + "/interrupt", {}).catch(() => {});
    notice(
      "Recording interrupted. " +
        e.message +
        " Check Recordings before repacking.",
      true,
    );
  } finally {
    releaseWatermark();
    clearInterval(clock);
    byId("timer").textContent = "00:00";
    current = null;
    recording = null;
    busy = false;
    images = {};
    byId("scan").value = "";
    byId("po").value = "";
    refresh();
    focusScanner();
  }
}
function stopOnMatchingScan(value, scannedAt) {
  if (value !== current.tracking) {
    notice(
      "Still recording " +
        current.tracking +
        ". Scan that same waybill to finish.",
      true,
    );
    tone(220);
    focusScanner();
    return;
  }
  if (scannedAt - lastStart < REPEAT_GUARD_MS) {
    notice("Immediate repeat ignored. Recording continues.");
    return;
  }
  finalScanMs = Math.max(0, Math.round(scannedAt - encoderStartedAt));
  stopActiveRecording();
}
function stopActiveRecording() {
  cameraScanner.hold(current.tracking);
  busy = true;
  refresh();
  recording.stop();
}
byId("manualStop").onclick = () => {
  if (current && !busy && !capturing && recording?.state === "recording")
    stopActiveRecording();
};

byId("scanForm").onsubmit = async (e) => {
  e.preventDefault();
  if (busy || capturing || stationIssue) return;
  const value = byId("scan").value.trim();
  if (!value) return;
  if (draftTracking && draftTracking !== value) {
    notice(
      "These photos belong to " +
        draftTracking +
        ". Use that number or clear the photos to change parcels.",
      true,
    );
    return;
  }
  if (current) {
    byId("scan").value = "";
    stopOnMatchingScan(value, performance.now());
    return;
  }
  busy = true;
  refresh();
  try {
    if (window.AudioContext) {
      sound ||= new AudioContext();
      sound.resume().catch(() => {});
    }
    notice("");
    const scan = scannedWaybill;
    scannedWaybill = null;
    if (scan && !draftPhotos.has("waybill") &&
        (value === scan.value || (scan.isUpc && value === "0" + scan.value))) {
      const photo = {
        slot: "waybill", tracking: value, capturedAt: scan.frame.capturedAt,
        blob: await encodePhoto(scan.frame, value),
      };
      await saveDraftPhoto(photo);
      showDraftPhoto(photo);
    }
    await startRecording(value);
    byId("scan").value = "";
  } catch (err) {
    releaseWatermark();
    busy = false;
    notice("Could not start recording. " + err.message, true);
    refresh();
    byId("scan").value = value;
    focusScanner();
    byId("scan").select();
  }
};
async function takePhoto(slot) {
  const tracking = current?.tracking || byId("scan").value.trim();
  if (busy || capturing) return;
  if (draftTracking && tracking !== draftTracking) {
    notice(
      "Use " + draftTracking + " or clear the photos to change parcels.",
      true,
    );
    return;
  }
  let capturedSlot;
  const key = current?.id;
  if (key && slot === "waybill") cameraScanner.hold(tracking);
  capturing = true;
  refresh();
  try {
    if (stream?.getVideoTracks()[0]?.readyState !== "live")
      await camera(byId("cameraSelect").value);
    const frame = captureFrame();
    const blob = await encodePhoto(frame, tracking);
    if (key) {
      await request("/api/" + key + "/photo/" + slot, blob);
      if (current?.id === key)
        images[slot] = "/media/" + key + "/" + slot + "?v=" + Date.now();
    } else {
      const photo = {
        slot, tracking, blob, capturedAt: frame.capturedAt,
        source: tracking ? null : await canvasBlob(frame.canvas, "image/png"),
      };
      await saveDraftPhoto(photo);
      showDraftPhoto(photo);
    }
    if (current?.id === key) capturedSlot = slot;
  } catch (e) {
    notice("Photo failed. " + e.message, true);
  } finally {
    capturing = false;
    refresh(capturedSlot);
    focusScanner();
  }
}
window.addEventListener("beforeunload", (e) => {
  if (current || capturing || (draftPhotos.size && (!window.isSecureContext || busy))) {
    e.preventDefault();
    e.returnValue = "";
  }
});
if (!liveCameraAvailable) {
  byId("enable").hidden = true;
  byId("placeholder").querySelector("strong").textContent = cameraHelp;
  byId("cameraSelect").closest(".cameraFoot").hidden = true;
}
cameraOptions().catch(() => {});
navigator.mediaDevices?.addEventListener("devicechange", () =>
  cameraOptions(byId("cameraSelect").value).catch(() => {}),
);
refresh();

async function initializeStation() {
  // The HTTP phone preview has no Web Locks. Keep its existing tab-local workflow.
  if (!window.isSecureContext) {
    busy = false;
    refresh();
    return;
  }
  try {
    await navigator.locks.request("snap-wrap-packing-station", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        stationIssue = "The packing station is open in another tab. Use that tab, or close it and refresh here.";
        busy = false;
        refresh();
        return;
      }
      for (const photo of await openPhotoDraft()) showDraftPhoto(photo);
      if (draftTracking) byId("scan").value = draftTracking;
      busy = false;
      refresh();
      focusScanner();
      await new Promise(() => {}); // Chrome releases the lock when this page closes.
    });
  } catch (error) {
    stationIssue = "Could not open saved photos. Check browser storage and refresh. " + error.message;
    busy = false;
    refresh();
  }
}
initializeStation();
