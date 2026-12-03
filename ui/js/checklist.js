import { byId, slots, item, thumbnail } from "./view.js";

export function renderStation({
  capturedSlot,
  cameraActive,
  current,
  busy,
  stationIssue,
  capturing,
  draftTracking,
  images,
  takePhoto,
}) {
  const photoCount = Object.keys(images).length;
  const disabled = busy || !!stationIssue;
  byId("scan").disabled = disabled || capturing;
  byId("scanPhoto").disabled = disabled || capturing;
  byId("clearPhotos").hidden = !!current || !photoCount;
  byId("clearPhotos").disabled = disabled || capturing;
  byId("scanPhoto").textContent = current
    ? "Scan waybill photo to stop"
    : "Scan waybill photo";
  byId("platform").disabled = byId("po").disabled = disabled || !!current;
  byId("cameraSelect").disabled =
    disabled || capturing || !!current || photoCount > 0;
  byId("enable").disabled = byId("demo").disabled = disabled || capturing;
  byId("libraryTab").disabled = busy || !!current;
  byId("settingsTab").disabled = busy || capturing || !!current;
  byId("submitScan").disabled = disabled || capturing;
  byId("submitScan").hidden = !!current;
  byId("manualStop").hidden = !current;
  byId("manualStop").disabled = disabled || capturing;
  byId("state").textContent = stationIssue ? "Unavailable" : busy
    ? "Working…"
    : current
      ? "Recording"
      : "Standby";
  byId("state").classList.toggle("live", !!current);
  byId("hint").textContent = stationIssue || (current
    ? "Move the waybill out of view. Show " + current.tracking + " again to stop and save."
    : cameraActive
      ? "Show the outbound waybill barcode or QR code to the camera to start recording."
      : "Enable the camera to start by showing a waybill, or enter the tracking number.");
  byId("photoHint").textContent = current
    ? "All checklist photos, including the waybill, keep the video running."
    : photoCount
      ? "These photos will be saved " +
        (draftTracking ? "with " + draftTracking : "with the next parcel") +
        " when recording starts."
      : "Choose Capture to take a photo before or during recording.";
  byId("count").textContent = photoCount + " / " + Object.keys(slots).length;
  byId("slots").replaceChildren(
    ...Object.entries(slots).map(([key, label]) => {
      const slot = item("div", "", "slot");
      if (key === capturedSlot) slot.classList.add("justCaptured");
      const action = images[key] ? "Retake" : "Capture";
      const button = item("button", "", "photoAction");
      button.type = "button";
      button.setAttribute("aria-label", action + " " + label);
      button.append(item("strong", label), item("span", action));
      button.disabled = disabled || capturing;
      button.onclick = () => takePhoto(key);
      slot.append(button);
      if (images[key]) slot.append(thumbnail(images[key], label));
      return slot;
    }),
  );
}
