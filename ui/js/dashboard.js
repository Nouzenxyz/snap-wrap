import { setupCatalog, videoStatus } from "./catalog.js";
import { request } from "./api.js";
import { byId, slots, item, notice, thumbnail, focusScanner } from "./view.js";
let selected;
function photoLabel(key) {
  return key === "side-by-side" ? "Side by side" : slots[key];
}

export function photoSummary(row) {
  const missing = row.slots.filter((key) => !row.photos.includes(key));
  let summary = row.photos.length + "/" + row.slots.length + " photos";
  if (missing.length === 1) {
    const key = missing[0];
    summary += " · Missing " + (key === "waybill" ? "waybill" : photoLabel(key).toLowerCase());
  } else if (missing.length) {
    summary += " · " + missing.length + " missing";
  }
  return summary;
}
byId("filterToggle").onclick = () => {
  const fields = byId("filterFields");
  fields.hidden = !fields.hidden;
  byId("filterToggle").setAttribute("aria-expanded", String(!fields.hidden));
};
function tab(active, savedParcel) {
  const names = ["station", "library", "settings"];
  const previous = names.find(name => !byId(name).hidden);
  if (previous !== active) {
    byId(active).dataset.direction = names.indexOf(active) > names.indexOf(previous) ? "forward" : "back";
    const from = byId(previous + "Tab").getBoundingClientRect();
    const to = byId(active + "Tab").getBoundingClientRect();
    byId(active + "Tab").style.setProperty("--tab-offset", (from.x - to.x) + "px");
    byId(active + "Tab").style.setProperty("--tab-scale", from.width / to.width);
  }
  for (const name of names) {
    byId(name).hidden = name !== active;
    const button = byId(name + "Tab");
    button.classList.toggle("chosen", name === active);
    if (name === active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  if (active !== "library") byId("detail").querySelector("video")?.pause();
  notice("");
  if (active === "library") {
    loadOverview();
    search(savedParcel?.id, 1, savedParcel);
    byId("query").focus({ preventScroll: true });
  } else if (active === "station") focusScanner();
  else byId(active + "Title").focus();
}
export function reviewSavedParcel(parcel) {
  byId("query").value = parcel.tracking;
  for (const id of Object.values(filterFields)) byId(id).value = "";
  tab("library", parcel);
}
for (const name of ["station", "library", "settings"])
  byId(name + "Tab").onclick = () => tab(name);
async function loadOverview() {
  try {
    const stats = await request("/api/overview");
    byId("todayTotal").textContent = stats.today;
    byId("allTotal").textContent = stats.total;
    byId("interruptedTotal").textContent = stats.interrupted;
  } catch (error) {
    notice(error.message, true);
  }
}
let searchVersion = 0;
let searchTimer,
  page = 1;
const filterFields = {
  start: "startDate",
  end: "endDate",
  platform: "platformFilter",
  status: "statusFilter",
};
byId("query").oninput = () => {
  ++searchVersion;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => search(), 160);
};
for (const id of Object.values(filterFields))
  byId(id).onchange = () => search();
byId("prevPage").onclick = () => search(null, page - 1);
byId("nextPage").onclick = () => search(null, page + 1);
async function search(openId, requestedPage = 1, savedParcel) {
  clearTimeout(searchTimer);
  byId("library").classList.remove("reviewing");
  const version = ++searchVersion,
    q = byId("query").value.trim();
  const params = new URLSearchParams({ q, page: String(requestedPage) });
  for (const [name, id] of Object.entries(filterFields)) {
    if (byId(id).value) params.set(name, byId(id).value);
  }
  const filtered = Object.keys(filterFields).some((name) => params.has(name));
  try {
    byId("filterToggle").textContent = filtered ? "Filters •" : "Filters";
    const { rows, hasMore } = await request("/api/search?" + params);
    if (version !== searchVersion) return;
    page = requestedPage;
    byId("resultPager").hidden = page === 1 && !hasMore;
    byId("prevPage").disabled = page === 1;
    byId("nextPage").disabled = !hasMore;
    byId("pageNumber").textContent = "Page " + page;
    const suggestions = rows.some((row) => row.suggestion);
    byId("resultHeading").textContent =
      q || filtered
        ? (suggestions ? "Similar parcels" : "Matching parcels") +
          (page === 1 && !hasMore ? " (" + rows.length + ")" : "")
        : "Recent parcels";
    byId("results").replaceChildren();
    byId("detail").replaceChildren(
      item("p", "Select a parcel to review its video and photos."),
    );
    if (!rows.length)
      byId("results").append(
        item(
          "p",
          filtered
            ? "No parcels match these filters."
            : q
              ? "No matching tracking number, return code or PO."
              : "Saved parcels will appear here.",
          "empty",
        ),
      );
    for (const row of rows) {
      const b = item("button", "", "result");
      const title = item("span", "", "resultTitle");
      title.append(item("strong", row.tracking), item("small", row.status));
      if (row.folderMissing || !row.hasVideo && row.status !== "Recording") title.append(item("small", videoStatus(row)));
      b.append(
        title,
        item(
          "span",
          [
            row.platform,
            row.started.replace("T", " "),
            row.demo && "Demo",
            row.po && "PO " + row.po,
          ]
            .filter(Boolean)
            .join(" · "),
          "sub",
        ),
        item("span", photoSummary(row), "sub"),
      );
      const selectRow = (openReview) => {
        selected?.classList.remove("selected");
        selected = b;
        b.classList.add("selected");
        showDetail(row, !savedParcel && row.id === openId);
        byId("library").classList.toggle("reviewing", openReview);
      };
      b.onclick = () => selectRow(true);
      byId("results").append(b);
      if (row.id === openId || (!openId && row === rows[0] && !suggestions))
        selectRow(row.id === openId);
    }
    if (savedParcel && !rows.some((row) => row.id === openId)) {
      showDetail(savedParcel, false);
      byId("library").classList.add("reviewing");
    }
  } catch (e) {
    if (version !== searchVersion) return;
    byId("resultHeading").textContent = "Search unavailable";
    byId("results").replaceChildren(item("p", e.message, "empty"));
    byId("detail").replaceChildren();
    byId("resultPager").hidden = true;
  }
}
function showDetail(row, editingPo) {
  const d = byId("detail"),
    metadata = item("dl", "", "recordMetadata");
  const fields = [
    ["Outbound waybill", row.tracking],
    ["Recorded at", row.started.replace("T", " ")],
    ["Marketplace", row.platform],
    ["Recording status", (row.demo ? "Demo · " : "") + row.status],
  ];
  const missingPhotos = row.slots.filter((key) => !row.photos.includes(key));
  if (missingPhotos.length) fields.push(["Missing photos", missingPhotos.map(key => {
    const state = row.fileStates[key];
    return photoLabel(key) + (state === "trash" ? " (in Trash)" : state === "deleted" ? " (deleted)" : "");
  }).join(", ")]);
  if (row.videoName) fields.push(["Video filename", row.videoName]);
  for (const [label, value] of fields)
    metadata.append(item("dt", label), item("dd", value));
  const back = item("button", "‹ Results", "backResults");
  back.onclick = () => {
    byId("library").classList.remove("reviewing");
    selected?.focus({ preventScroll: true });
  };
  const heading = item("div", "", "detailHead");
  heading.append(item("h2", row.tracking));
  const tabs = item("div", "", "segment");
  tabs.setAttribute("aria-label", "Parcel review");
  const videoPane = item("div", "", "videoPane");
  const photosPane = item("div");
  const infoPane = item("div");
  infoPane.append(metadata);
  d.replaceChildren(back, heading);
  if (row.status !== "Recording") {
    const download = item("a", "Export parcel");
    download.href = "/api/" + row.id + "/export";
    download.download = "";
    heading.append(download);
  }
  if (row.status !== "Recording") {
    const manage = item("button", "Manage files");
    manage.onclick = () => manageFiles(row);
    heading.append(manage);
  }
  if (row.canOpenFolder) {
    const openFolder = item("button", "View in File Explorer");
    const folderStatus = item("p");
    folderStatus.setAttribute("role", "status");
    folderStatus.hidden = true;
    openFolder.onclick = async () => {
      openFolder.disabled = true;
      folderStatus.hidden = false;
      folderStatus.textContent = "Opening the parcel folder…";
      try {
        const { folder } = await request("/api/" + row.id + "/folder", {});
        folderStatus.textContent = folder || "Requested File Explorer.";
      } catch (error) {
        folderStatus.textContent = error.message;
      } finally {
        openFolder.disabled = false;
      }
    };
    heading.append(openFolder);
    d.append(folderStatus);
  }
  if (row.hasVideo) {
    const v = item("video");
    v.controls = true;
    v.preload = "metadata";
    v.src = "/media/" + row.id + "/video";
    videoPane.append(v);
    if (row.finalScanMs != null) {
      const jump = item("button", "Jump to final scan");
      jump.disabled = true;
      v.onloadedmetadata = () => { jump.disabled = false; };
      jump.onclick = async () => {
        try {
          const seconds = Math.min(row.finalScanMs / 1000, v.duration);
          v.currentTime = Math.max(0, seconds - 1);
          await v.play();
        } catch (error) {
          notice("Could not play the final scan. " + error.message, true);
        }
      };
      videoPane.append(jump);
    }
  } else videoPane.append(item("p", videoStatus(row)));
  for (const [key, name, route, id, action] of [
    ["po", "PO number", "po", "editPo", "Save PO"],
    ["returnCode", "Return code", "return-code", "editReturn", "Save return code"],
  ]) {
    const form = item("form", "", "inline"), input = item("input"), label = item("label", name);
    input.id = id;
    input.maxLength = 180;
    input.value = row[key] || "";
    label.htmlFor = id;
    form.append(input, item("button", action));
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await request("/api/" + row.id + "/" + route, { [key]: input.value });
        notice(name + " saved.");
        await search(row.id, page);
      } catch (err) {
        notice(err.message, true);
      }
    };
    infoPane.append(label, form);
  }
  const grid = item("div", "", "photos");
  photosPane.append(grid);
  d.append(tabs, videoPane, photosPane, infoPane);
  const views = [
    ["Video", videoPane],
    ["Photos " + row.photos.length + "/" + row.slots.length, photosPane],
    ["Details", infoPane],
  ];
  for (const [name, pane] of views) {
    const button = item("button", name);
    button.onclick = () => {
      for (const [, other] of views) other.hidden = other !== pane;
      for (const tab of tabs.children)
        tab.setAttribute("aria-pressed", String(tab === button));
      if (pane !== videoPane) videoPane.querySelector("video")?.pause();
    };
    tabs.append(button);
  }
  tabs.children[editingPo ? 2 : row.hasVideo ? 0 : 1].click();
  for (const key of row.slots) {
    const name = photoLabel(key);
    const slot = item("div", "", "slot");
    slot.append(
      thumbnail(
        row.photos.includes(key) ? "/media/" + row.id + "/" + key : null,
        name,
      ),
      item("strong", name),
    );
    grid.append(slot);
  }
}
byId("searchForm").onsubmit = (e) => {
  e.preventDefault();
  search();
};
byId("clear").onclick = () => {
  byId("query").value = "";
  for (const id of Object.values(filterFields)) byId(id).value = "";
  search();
};

const manageFiles = setupCatalog(async row => {
  byId("query").value = row.tracking;
  for (const id of Object.values(filterFields)) byId(id).value = "";
  await search(row.id, 1, row);
  const video = byId("detail").querySelector("video");
  if (video) video.play().catch(() => {});
}, () => Promise.all([loadOverview(), search(null, page)]));
