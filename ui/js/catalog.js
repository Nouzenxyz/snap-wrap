import { request } from "./api.js";
import { byId, item, slots } from "./view.js";

export function videoStatus(row) {
  if (row.folderMissing) return "Parcel folder missing";
  if (row.fileStates.video === "trash") return "Video in Trash";
  if (row.fileStates.video === "deleted") return "Video deleted";
  if (row.status === "Recording") return "Recording";
  return row.hasVideo ? "Video available" : "Video missing";
}

function label(target) {
  if (target === "parcel") return "Entire parcel";
  if (target === "video") return "Video";
  return slots[target] || "Side by side";
}

function button(text, click) {
  const element = item("button", text);
  element.type = "button";
  element.onclick = click;
  return element;
}

export function setupCatalog(openReview, refreshDashboard) {
  const catalog = byId("catalogDialog"), manage = byId("manageDialog");
  let mode = "all", page = 1, sequence = 0, pending = false;
  async function load() {
    const version = ++sequence;
    const params = new URLSearchParams({ catalog: mode, page, q: byId("catalogQuery").value.trim() });
    byId("catalogRows").replaceChildren();
    byId("catalogStatus").textContent = "Loading…";
    byId("catalogNext").disabled = true;
    byId("catalogPrev").disabled = page === 1;
    byId("catalogPage").textContent = "Page " + page;
    try {
      const { rows, hasMore } = await request("/api/search?" + params);
      if (version !== sequence) return;
      if (!rows.length && page > 1) { page--; return load(); }
      byId("catalogStatus").textContent = rows.length ? "" : "No matching items.";
      byId("catalogNext").disabled = !hasMore;
      for (const row of rows) {
        const tr = item("tr"), controls = item("td");
        const fileText = mode === "trash"
          ? row.trashed ? "Entire parcel" : Object.keys(row.fileStates).filter(k => row.fileStates[k] === "trash").map(label).join(", ")
          : videoStatus(row) + " · " + row.photos.length + "/" + row.slots.length + " photos";
        tr.append(item("td", row.started.replace("T", " ")), item("td", row.tracking),
          item("td", row.platform), item("td", fileText), controls);
        if (mode === "all") controls.append(button(row.hasVideo ? "Play" : "Review", () => {
          catalog.close();
          openReview(row);
        }));
        if (row.status !== "Recording")
          controls.append(button("Manage files", () => showManage(row, mode === "trash")));
        byId("catalogRows").append(tr);
      }
    } catch (error) {
      if (version === sequence) byId("catalogStatus").textContent = error.message;
    }
  }

  function showManage(row, inTrash = false) {
    const target = byId("manageTarget"), actions = byId("fileActions"), status = byId("manageStatus");
    const targets = inTrash
      ? row.trashed ? ["parcel"] : Object.keys(row.fileStates).filter(k => row.fileStates[k] === "trash")
      : ["parcel", ...(row.hasVideo ? ["video"] : []), ...row.photos];
    byId("manageTitle").textContent = "Manage files · " + row.tracking;
    target.replaceChildren(...targets.map(k => new Option(label(k), k)));
    status.textContent = "";
    function choices() {
      actions.replaceChildren();
      status.textContent = "";
      for (const [action, caption] of inTrash ? [["restore","Restore"],["purge","Delete permanently"]] : [["trash","Move to Trash"]]) {
        actions.append(button(caption, () => {
          const selected = target.value;
          status.textContent = caption + " · " + label(selected) + " · " + row.tracking + "?" +
            (action === "purge" ? " This cannot be undone." : "");
          actions.replaceChildren(button("Cancel", choices), button("Confirm " + caption.toLowerCase(), async () => {
            if (pending) return;
            pending = true;
            target.disabled = byId("closeManage").disabled = true;
            for (const b of actions.children) b.disabled = true;
            try {
              await request("/api/" + row.id + "/" + action, { target: selected });
              manage.close();
              if (catalog.open) await load();
              await refreshDashboard();
            } catch (error) { choices(); status.textContent = error.message; }
            finally { pending = target.disabled = byId("closeManage").disabled = false; }
          }));
        }));
      }
    }
    target.onchange = choices;
    choices();
    manage.showModal();
  }

  for (const [id, view] of [["allRecordings","all"],["openTrash","trash"]]) {
    byId(id).onclick = () => {
      mode = view; page = 1;
      byId("catalogTitle").textContent = mode === "all" ? "All recordings" : "Trash";
      byId("catalogQuery").value = "";
      catalog.showModal();
      load();
    };
  }
  byId("catalogQuery").oninput = () => { page = 1; load(); };
  byId("catalogPrev").onclick = () => { page--; load(); };
  byId("catalogNext").onclick = () => { page++; load(); };
  byId("closeCatalog").onclick = () => catalog.close();
  byId("closeManage").onclick = () => manage.close();
  manage.oncancel = event => { if (pending) event.preventDefault(); };
  return showManage;
}
