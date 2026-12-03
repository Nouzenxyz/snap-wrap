// Run with Node, Playwright on NODE_PATH, installed Google Chrome and python on PATH.
// node tests/chrome-demo.cjs drafts|search|short|handsFree
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright");

const project = path.resolve(__dirname, "..");
let temp, server, origin, browser, page;

async function launch(termsState) {
  browser = await chromium.launchPersistentContext(path.join(temp, "profile"), {
    channel: "chrome", headless: false, viewport: { width: 1400, height: 950 },
  });
  page = browser.pages()[0];
  page.setDefaultTimeout(10000);
  await page.goto(origin);
  if (termsState === "returning") assert.ok(await page.locator("#termsDialog").isHidden());
  if (termsState === "first") {
    await page.mouse.click(2, 2);
    assert.ok(await page.locator("#termsDialog").isVisible());
    await page.locator("#declineTerms").click();
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#termsDialog").isVisible());
    assert.equal(await page.locator("#slots button").count(), 0);
  }
  if (await page.locator("#termsDialog").isVisible()) {
    assert.ok(await page.locator("#acceptTerms").isDisabled());
    await page.locator("#agreeTerms").check();
    await page.getByRole("button", { name: "Accept and continue" }).click();
  }
  await ready();
}

async function dismissPopups() {
  await page.locator(".termsBody h3").first().click();
  assert.ok(await page.locator("#termsDialog").isVisible());
  await page.mouse.click(2, 2);
  assert.ok(await page.locator("#termsDialog").isHidden());
  await page.locator("#stationTab").click();
  await demo();
  await capture("Item front");
  const preview = page.getByTitle("View Item front");
  await preview.click();
  await page.locator("#largePhoto").click();
  assert.ok(await page.locator("#photoDialog").isVisible());
  await page.mouse.click(2, 2);
  assert.ok(await page.locator("#photoDialog").isHidden());
  assert.ok(await preview.evaluate(el => el === document.activeElement));
}

async function terms() {
  await page.reload();
  await ready();
  assert.ok(await page.locator("#termsDialog").isHidden());
  await page.locator("#settingsTab").click();
  await page.locator("#themeLight").click();
  await browser.close();
  await launch("returning");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await page.locator("#settingsTab").click();
  await page.locator("#showTerms").click();
  assert.ok(await page.locator("#termsDialog").isVisible());
  assert.ok(await page.locator("#acceptTerms").isHidden());
  await dismissPopups();
  await page.locator("#settingsTab").click();
  await page.locator("#themeDark").click();
  for (const width of [1280, 768, 640, 360]) {
    await page.setViewportSize({ width, height: 800 });
    for (const id of ["stationTab", "libraryTab", "settingsTab"]) {
      await page.locator("#" + id).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  console.log("Passed first-open checkbox, persistent acceptance and theme, Settings review and responsive navigation.");
}

async function ready() {
  await page.waitForFunction(() =>
    document.querySelector("#slots button") && !document.querySelector("#scan").disabled);
}

async function management() {
  const tracking = "FICT-MANAGE";
  assert.equal(await page.locator("#demo").count(), 0);
  assert.deepEqual(await page.locator("header nav button").allTextContents(), ["Packing station", "Dashboard", "Settings"]);
  await page.locator("#settingsTab").click();
  const guide = page.locator("#about details");
  assert.equal(await guide.evaluate(el => el.open), false);
  await guide.locator("summary").focus();
  await page.keyboard.press("Enter");
  assert.ok(await guide.getByRole("heading", {name:"Storage and backup"}).isVisible());
  await page.keyboard.press("Enter");
  assert.equal(await guide.evaluate(el => el.open), false);
  assert.match(await page.locator("#about").innerText(), /Version 0\.3\.1/);
  assert.match(await page.locator("#about").innerText(), /Nouzen Tech.*Developed by Aaron Fernandez/);
  await page.locator("#stationTab").click();
  await demo();
  await capture("Item front");
  await scan(tracking);
  await state("Recording");
  await stopAndSave(tracking);
  await page.locator("#libraryTab").click();
  await page.locator("#allRecordings").click();
  await page.locator("#catalogQuery").fill(tracking);
  await page.locator("#catalogRows").getByRole("button", {name:"Play"}).click();
  await page.waitForFunction(() => document.querySelector("#detail video")?.currentTime > 0.15);
  const pixels = await page.locator("#detail video").evaluate(video => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0);
    const baseline = ctx.getImageData(10, canvas.height - 10, 1, 1).data;
    const side = Math.round(Math.min(canvas.width, canvas.height) * 0.085);
    const inset = Math.round(side * 0.24);
    const region = ctx.getImageData(canvas.width-side-inset, canvas.height-side-inset, side, side).data;
    let peak = 0;
    for (let i=0; i<region.length; i+=4) peak = Math.max(peak, region[i]-baseline[0]);
    const reference = ctx.getImageData(10, canvas.height / 2, 1, 1).data;
    return { peak, footerDifference: Math.max(...[0,1,2].map(c => Math.abs(reference[c]-baseline[c]))) };
  });
  console.log("Decoded watermark", pixels);
  assert.ok(pixels.footerDifference < 8, "No footer strip in saved video");
  assert.ok(pixels.peak>30 && pixels.peak<100, "Translucent logo in decoded lower-right video pixels");
  await page.locator("#detail").getByRole("button", {name:"Manage files"}).click();
  await page.locator("#manageTarget").selectOption("video");
  await page.getByRole("button", {name:"Move to Trash",exact:true}).click();
  await page.getByRole("button", {name:"Confirm move to trash"}).click();
  await page.locator("#results").getByText("Video in Trash").waitFor();
  await page.locator("#openTrash").click();
  await page.locator("#catalogRows").getByRole("button", {name:"Manage files"}).click();
  await page.getByRole("button", {name:"Restore",exact:true}).click();
  await page.getByRole("button", {name:"Confirm restore"}).click();
  await page.locator("#catalogStatus").getByText("No matching items.").waitFor();
  await page.locator("#closeCatalog").click();
  await page.locator("#detail video").waitFor();
  console.log("Passed About, recording list, playback, video removal and restoration.");
}

async function motion() {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [tab, direction] of [["library","forward"],["settings","forward"],["station","back"]]) {
    const result = await page.evaluate(tab => {
      document.getElementById(tab + "Tab").click();
      const panel = document.getElementById(tab);
      return [panel.dataset.direction, getComputedStyle(panel).animationName,
        getComputedStyle(document.getElementById(tab + "Tab"), "::after").animationName];
    }, tab);
    assert.deepEqual(result, [direction, "workspaceEnter", "tabGlide"]);
  }
  await demo();
  await capture("Item front");
  await capture("Item front");
  assert.equal(await page.locator(".justCaptured button").first().getAttribute("aria-label"), "Retake Item front");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator("#settingsTab").click();
  await page.locator("#showTerms").click();
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  await page.locator("#closeTerms").click();
  await page.locator("#stationTab").click();
  console.log("Passed directional navigation, capture and retake feedback, and reduced motion.");
}

async function stationFit() {
  async function measure(stage) {
    for (const [width, height] of [[1920,1008], [1536,806], [1366,696], [1280,672], [1024,640]]) {
      await page.setViewportSize({ width, height });
      const bounds = await page.evaluate(() => ({
        page: document.documentElement.scrollHeight,
        width: document.documentElement.scrollWidth,
        lastTile: document.querySelector("#slots .slot:last-child").getBoundingClientRect().bottom,
        footer: document.querySelector("footer").getBoundingClientRect().bottom,
      }));
      console.log(stage, width, height, bounds);
      assert.ok(bounds.page <= height + 1 && bounds.width <= width && bounds.lastTile <= height &&
        bounds.footer <= height + 1, "Station must fit in the usable viewport");
    }
  }
  await measure("standby");
  await demo();
  for (const label of ["Item front", "Item back", "Left side", "Right side", "Accessories", "Receipt", "Clear waybill"])
    await capture(label);
  await measure("seven draft thumbnails");
  await scan("FICT-FIT");
  await state("Recording");
  await measure("recording");
  await stopAndSave("FICT-FIT");
  await measure("saved");
}

async function demo() {
  await page.evaluate(() => {
navigator.mediaDevices.getUserMedia = async () => {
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
  setInterval(draw, 100);
  return feed;
}
  });
  await page.locator("#enable").click();
  await page.waitForFunction(() => document.querySelector("#preview").readyState >= 2);
  await ready();
}

async function scan(value) {
  await page.locator("#scan").fill(value);
  await page.locator("#scan").press("Enter");
}

async function state(value) {
  await page.waitForFunction((v) => document.querySelector("#state").textContent === v, value);
}

async function capture(label) {
  await page.getByRole("button", { name: new RegExp("^(Capture|Retake) " + label + "$") }).click();
  await ready();
  assert.equal(await page.getByRole("button", { name: "Retake " + label, exact: true }).count(), 1);
}

// Change only the demo canvas backdrop. The preview, capture, watermark and uploads
// still run through the same handlers as a packer's clicks.
async function backdrop(color) {
  await page.evaluate(async (color) => {
    if (!window.demoColor) {
      const original = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function (...args) {
        if (this.fillStyle !== "#163c32") return original.apply(this, args);
        this.fillStyle = window.demoColor;
        return original.apply(this, args);
      };
    }
    window.demoColor = color;
    const video = document.querySelector("#preview");
    await new Promise((resolve) => video.requestVideoFrameCallback(() =>
      video.requestVideoFrameCallback(resolve)));
  }, color);
}

async function thumbnailData(selector) {
  return page.locator(selector).evaluateAll(async (imgs) => {
    const result = {};
    for (const img of imgs) {
      await img.decode();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const bytes = await (await fetch(img.src)).arrayBuffer();
      const hash = await crypto.subtle.digest("SHA-256", bytes);
      result[img.alt] = {
        rgb: Array.from(ctx.getImageData(20, 20, 1, 1).data).slice(0, 3),
        hash: Array.from(new Uint8Array(hash)).join(","),
      };
    }
    return result;
  });
}

async function stopAndSave(tracking) {
  await page.waitForTimeout(1800);
  await scan(tracking);
  await state("Standby");
  assert.match(await page.locator("#message").innerText(), /Video saved/);
}

async function review(tracking) {
  await page.locator("#libraryTab").click();
  await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/search" && url.searchParams.get("q") === tracking;
    }),
    page.locator("#query").fill(tracking),
  ]);
  const row = page.locator("#results button").filter({ has: page.getByText(tracking, { exact: true }) })
    .filter({ hasText: "Saved" });
  await row.click();
  return row;
}

async function drafts() {
  const tracking = "FICT-DRAFT-01";
  await demo();
  await backdrop("#f04020");
  await capture("Item front");
  await backdrop("#2048e0");
  await capture("Item back");
  const initial = await thumbnailData("#slots img");
  await backdrop("#20d048");
  await capture("Item front");
  const retaken = await thumbnailData("#slots img");
  assert.deepEqual(initial["Item back"], retaken["Item back"]);
  assert.ok(initial["Item front"].rgb[0] > 220);
  assert.ok(retaken["Item front"].rgb[1] > 190 && retaken["Item back"].rgb[2] > 200);
  async function restored() {
    await ready();
    assert.equal(await page.locator("#count").innerText(), "2 / 7");
    assert.equal(await page.locator("#scan").inputValue(), "");
    assert.deepEqual(await thumbnailData("#slots img"), retaken);
  }
  const other = await browser.newPage();
  await other.goto(origin);
  await other.waitForFunction(() => document.querySelector("#state").textContent === "Unavailable");
  assert.ok(await other.locator("#submitScan").isDisabled());
  assert.ok(await other.locator("#slots button").first().isDisabled());
  await other.locator("#libraryTab").click();
  await other.close();
  // Build the reference JPEGs before leaving the original tab. The dashboard
  // must match their pixels, tracking watermark and original capture times.
  const expected = await page.evaluate(async (tracking) => {
    const { openPhotoDraft } = await import("/js/photo-draft.js");
    const { encodePhoto } = await import("/js/watermark.js");
    const expected = {};
    for (const photo of await openPhotoDraft()) {
      const canvas = await createImageBitmap(photo.source);
      const blob = await encodePhoto({ canvas, capturedAt: photo.capturedAt }, tracking);
      canvas.close();
      const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
      expected[photo.slot] = Array.from(new Uint8Array(hash)).join(",");
    }
    return expected;
  }, tracking);
  await page.reload();
  await restored();
  await browser.close();
  await launch();
  await restored();
  await demo();
  await page.route("**/api/start", (route) => route.fulfill({
    status: 503, json: { error: "Simulated start failure" },
  }), { times: 1 });
  await scan(tracking);
  await page.getByText(/Could not start recording.*Simulated start failure/).waitFor();
  await page.route("**/photo/front", (route) => route.fulfill({
    status: 503, json: { error: "Simulated transfer failure" },
  }), { times: 1 });
  await scan(tracking);
  await page.getByText(/Could not start recording.*Simulated transfer failure/).waitFor();
  await page.reload();
  await restored();
  await demo();
  await page.evaluate(() => {
    const nativeStart = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function () {
      MediaRecorder.prototype.start = nativeStart;
      throw Error("Simulated encoder failure");
    };
  });
  await scan(tracking);
  await page.getByText(/Could not start recording.*Simulated encoder failure/).waitFor();
  await page.reload();
  await restored();
  await demo();
  await scan(tracking);
  await state("Recording");
  await capture("Clear waybill");
  await state("Recording");
  await stopAndSave(tracking);
  await review(tracking);
  await page.getByRole("button", { name: "Photos 3/7" }).click();
  const saved = await thumbnailData("#detail img");
  assert.equal(saved["Item front"].hash, expected.front);
  assert.equal(saved["Item back"].hash, expected.back);
  assert.ok(saved["Clear waybill"]);
  await page.reload();
  await ready();
  assert.equal(await page.locator("#count").innerText(), "0 / 7");
  await demo();
  const next = "FICT-DRAFT-02";
  await scan(next);
  await state("Recording");
  assert.equal(await page.locator("#count").innerText(), "0 / 7");
  await stopAndSave(next);
  await page.locator("#scan").fill("FICT-BOUND");
  await capture("Accessories");
  const bound = await thumbnailData("#slots img");
  await page.reload();
  await ready();
  assert.equal(await page.locator("#scan").inputValue(), "FICT-BOUND");
  assert.deepEqual(await thumbnailData("#slots img"), bound);
  await scan("FICT-WRONG");
  await page.getByText(/These photos belong to FICT-BOUND/).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#clearPhotos").click();
  await ready();
  await browser.close();
  await launch();
  assert.equal(await page.locator("#count").innerText(), "0 / 7");
  console.log("Passed recovery, slot-only retake, Chrome restart, tab exclusion, failed start/partial transfer and retry, recovered dashboard images, live waybill, empty next parcel and persistent clear.");
}

async function search() {
  const current = "FICT-SEARCH-SEVEN", missing = "FICT-SEARCH-WAYBILL";
  const legacy = "FICT-SEARCH-SIX", few = "FICT-SEARCH-FEW";
  const labels = ["Item front", "Item back", "Left side", "Right side", "Accessories", "Receipt"];
  await demo();
  for (const tracking of [current, missing, few]) {
    await scan(tracking);
    await state("Recording");
    for (const label of tracking === few ? ["Receipt"] : labels) await capture(label);
    if (tracking === current) await capture("Clear waybill");
    await stopAndSave(tracking);
  }
  // Make a version-one fixture in the temporary store using this trial's demo media.
  const makeLegacy = [
    "import json, shutil, sys",
    "from pathlib import Path",
    "from snapwrap.storage import ParcelStore, LEGACY_SLOTS",
    "store = ParcelStore(Path(sys.argv[1]), False)",
    "with store.database() as db:",
    "    source, = store.search(db, sys.argv[2])",
    "    key = store.start(db, json.dumps(dict(tracking=sys.argv[3], format=source['videoName'].split('.')[-1], demo=True, platform='Shopee')))['id']",
    "    db.execute('UPDATE parcels SET checklist=1 WHERE id=?', (key,))",
    "    folder = store.directory / store.parcel(db, key)['folder']",
    "    for slot in LEGACY_SLOTS:",
    "        src = 'left-side' if slot == 'side-by-side' else slot",
    "        shutil.copyfile(store.media_path(db, source['id'], src), folder / (slot + '.jpg'))",
    "    store.update(db, key, 'chunk/0', store.media_path(db, source['id'], 'video').read_bytes())",
    "    store.update(db, key, 'finish', b'{}')",
  ].join("\n");
  execFileSync("python", ["-B", "-c", makeLegacy, path.join(temp, "parcels"), current, legacy], { cwd: project });
  await page.locator("#libraryTab").click();
  await page.locator("#filterToggle").click();
  await page.locator("#statusFilter").selectOption("Saved");
  await page.locator("#platformFilter").selectOption("Shopee");
  for (const [tracking, summary] of [
    [current, "7/7 photos"], [legacy, "6/6 photos"],
    [missing, "6/7 photos · Missing waybill"], [few, "1/7 photos · 6 missing"],
  ]) {
    await page.locator("#query").fill(tracking);
    await page.waitForFunction((tracking) => {
      const rows = document.querySelectorAll("#results button");
      return rows.length === 1 && rows[0].querySelector("strong").textContent === tracking;
    }, tracking);
    const row = page.locator("#results button");
    assert.equal(await row.locator("small").innerText(), "Saved");
    assert.equal(await row.locator(".sub").last().innerText(), summary);
    await row.focus();
    await row.press("Enter");
    await page.getByRole("button", { name: "Details", exact: true }).click();
    if (tracking === few) {
      assert.match(await page.locator("#detail").innerText(), /Item front, Item back, Left side, Right side, Accessories, Clear waybill/);
    }
    if (tracking === legacy) {
      await page.getByRole("button", { name: "Photos 6/6" }).click();
      assert.equal(Object.keys(await thumbnailData("#detail img")).length, 6);
      await page.getByRole("button", { name: "Side by side", exact: true }).waitFor();
    }
    console.log(tracking, "Saved |", summary);
  }
}

async function short() {
  const failures = [];
  for (let launchNumber = 1; launchNumber <= 3; launchNumber++) {
    if (launchNumber > 1) {
      await browser.close();
      await launch();
    }
    await demo();
    if (process.env.SNAP_WRAP_MEDIA_TRACE) {
      await page.evaluate(() => {
        const start = MediaRecorder.prototype.start;
        MediaRecorder.prototype.start = function (...args) {
          const since = performance.now();
          window.mediaEvents = [];
          for (const type of ["start", "dataavailable", "error", "stop"]) {
            this.addEventListener(type, (event) => window.mediaEvents.push([
              type, Math.round(performance.now() - since), event.data?.size,
            ]));
          }
          return start.apply(this, args);
        };
      });
    }
    await page.evaluate(() => {
      const state = document.querySelector("#state");
      // Observe the normal form workflow without modifying the media pipeline or clock.
      new MutationObserver(() => {
        if (state.textContent === "Recording" && !window.recordingSince)
          window.recordingSince = performance.now();
      }).observe(state, { childList: true });
      document.querySelector("#scanForm").addEventListener("submit", () => {
        if (window.recordingSince) window.elapsed = performance.now() - window.recordingSince;
      }, true);
    });
    for (const target of [1210, 1225, 1250, 1300]) {
      const tracking = "FICT-SHORT-" + launchNumber + "-" + target;
      await page.evaluate(() => { window.recordingSince = 0; });
      await scan(tracking);
      await state("Recording");
      await scan(tracking);
      assert.match(await page.locator("#message").innerText(), /Immediate repeat ignored/);
      assert.equal(await page.locator("#state").innerText(), "Recording");
      const repeat = await page.evaluate(() => window.elapsed);
      await page.locator("#scan").fill(tracking);
      await page.evaluate((target) => new Promise((resolve) => {
        setTimeout(resolve, Math.max(0, window.recordingSince + target - performance.now()));
      }), target);
      await page.locator("#scan").press("Enter");
      const stop = await page.evaluate(() => window.elapsed);
      assert.ok(stop >= 1200, "Stop must be beyond the repeat guard.");
      await state("Standby");
      const result = await page.locator("#message").innerText();
      const timing = tracking + " duplicate=" + repeat.toFixed(1) + "ms stop=" + stop.toFixed(1) + "ms";
      if (process.env.SNAP_WRAP_MEDIA_TRACE)
        console.log("MediaRecorder events [event, ms from start(), bytes]", await page.evaluate(() => window.mediaEvents));
      if (!result.startsWith("Video saved")) {
        failures.push(timing + " " + result);
        console.log(failures.at(-1));
        continue;
      }
      await review(tracking);
      try {
        const video = page.locator("#detail video");
        await video.evaluate((v) => v.play());
        const at = await video.evaluate((v) => v.currentTime);
        await page.waitForFunction((at) => {
          const v = document.querySelector("#detail video");
          return v.videoWidth > 0 && !v.error && v.currentTime > at + 0.15 &&
            v.getVideoPlaybackQuality().totalVideoFrames > 1;
        }, at, { timeout: 5000 });
        const end = await video.evaluate((v) => v.currentTime);
        console.log(timing, "dashboard playback", at.toFixed(3), "->", end.toFixed(3), "s");
      } catch (error) {
        failures.push(timing + " playback failed: " + error.message);
        console.log(failures.at(-1));
      }
      await page.locator("#stationTab").click();
    }
  }
  assert.deepEqual(failures, [], "Every short run must save and play.");
}

async function handsFree() {
  await demo();
  await page.waitForFunction(() => !!window.ZXing);
  const barcode = "000012345678", qr = "FICT-CAMERA-QR";
  // Supply pixels at the demo source. Do not fill the scan field, dispatch a
  // form event or call the decoder to start or stop either parcel.
  await page.evaluate((qr) => {
    const bars = document.createElement("canvas");
    bars.width = 520;
    bars.height = 180;
    const ink = bars.getContext("2d");
    ink.fillStyle = "white";
    ink.fillRect(0, 0, 520, 180);
    ink.fillStyle = "black";
    // Code 128-C: start, 00 00 12 34 56 78, checksum 98, stop.
    let x = 50;
    Array.from("2112322122222122221122321311233311212411124113112331112").forEach((width, i) => {
      if (i % 2 === 0) ink.fillRect(x, 25, Number(width) * 4, 130);
      x += Number(width) * 4;
    });
    const tile = document.createElement("canvas");
    const matrix = new ZXing.QRCodeWriter().encode(qr, ZXing.BarcodeFormat.QR_CODE, 0, 0, new Map());
    tile.width = tile.height = matrix.getWidth() * 8;
    const pixels = tile.getContext("2d");
    pixels.fillStyle = "white";
    pixels.fillRect(0, 0, tile.width, tile.height);
    pixels.fillStyle = "black";
    for (let y = 0; y < matrix.getHeight(); y++)
      for (let x = 0; x < matrix.getWidth(); x++)
        if (matrix.get(x, y)) pixels.fillRect(x * 8, y * 8, 8, 8);
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      fillText.call(this, text, ...args);
      if (text === "Simulated packing footage" && window.labelInView)
        this.drawImage(window.labelInView === "bars" ? bars : tile, 620, 260);
    };
    window.labelInView = "bars";
  }, qr);
  await state("Recording");
  assert.match(await page.locator("#message").innerText(), new RegExp(barcode));
  assert.equal(await page.locator("#recordingTracking").innerText(), barcode);
  const waybill = page.locator('#slots img[alt="Clear waybill"]');
  const stripe = await waybill.evaluate(async (img) => {
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return [650, 673].map((x) => ctx.getImageData(x, 300, 1, 1).data[0]);
  });
  assert.ok(stripe[0] > 220 && stripe[1] < 30, "Captured the presented white label and black bar");
  await page.waitForTimeout(2200);
  assert.equal(await page.locator("#scanCue").innerText(), "Recording · Move waybill away");
  await state("Recording");
  await capture("Clear waybill");
  await page.evaluate(() => { window.labelInView = "qr"; });
  await page.getByText("Still recording " + barcode + ".", { exact: false }).waitFor();
  // Alternating reads on a multi-code label still count as one presentation.
  await page.evaluate(() => { window.labelInView = "bars"; });
  await page.waitForTimeout(1600);
  await state("Recording");
  await page.evaluate(() => { window.labelInView = ""; });
  await page.getByText("Recording · Show same waybill to save", { exact: true }).waitFor();
  await page.evaluate(() => { window.labelInView = "bars"; });
  await state("Standby");
  await page.waitForTimeout(2000);
  await state("Standby");
  await review(barcode);
  const video = page.locator("#detail video");
  await page.getByRole("button", { name: "Jump to final scan" }).click();
  await page.waitForFunction(() => {
    const v = document.querySelector("#detail video");
    return v.currentTime > 2 && !v.paused && !v.seeking;
  });
  await page.evaluate(() => { window.labelInView = "qr"; });
  await page.waitForTimeout(1600);
  await state("Standby");
  await page.evaluate(() => { window.labelInView = ""; });
  await page.locator("#stationTab").click();
  await page.locator("#scan").fill(qr);
  await capture("Clear waybill");
  const existing = await thumbnailData("#slots img");
  await page.evaluate(() => { window.labelInView = "qr"; });
  await state("Recording");
  assert.deepEqual(await thumbnailData("#slots img"), existing);
  assert.match(await page.locator("#message").innerText(), new RegExp(qr));
  await page.waitForTimeout(2000);
  await state("Recording");
  await page.evaluate(() => { window.labelInView = ""; });
  await page.waitForTimeout(2100);
  await page.evaluate(() => { window.labelInView = "qr"; });
  await state("Standby");
  await page.waitForTimeout(1800);
  await state("Standby");
  await review(qr);
  await video.evaluate((v) => v.play());
  await page.waitForFunction(() => document.querySelector("#detail video").currentTime > 0.2);
  const rows = await page.evaluate(async () => (await fetch("/api/search")).json());
  assert.deepEqual(rows.map((row) => [row.tracking, row.status]), [[qr, "Saved"], [barcode, "Saved"]]);
  console.log("Passed camera-only start and matching stop for Code 128 and QR, held and mismatched labels, live waybill photo, dashboard isolation and playback of both videos.");
}

async function manualReview() {
  const tracking = "FICT-REVIEW-REPEAT";
  await demo();
  await scan(tracking);
  await state("Recording");
  await stopAndSave(tracking);
  await page.locator("#libraryTab").click();
  await page.locator("#filterToggle").click();
  await page.locator("#statusFilter").selectOption("Interrupted");
  await page.locator("#stationTab").click();
  await scan(tracking);
  await state("Recording");
  await scan("FICT-WRONG");
  await state("Recording");
  for (const label of ["Item front", "Item back", "Left side", "Right side", "Accessories", "Receipt"])
    await capture(label);
  assert.equal(await page.locator("#scan").inputValue(), "");
  const finished = page.waitForResponse((r) => r.url().endsWith("/finish"));
  await page.getByRole("button", { name: "Stop and save", exact: true }).click();
  const saved = await (await finished).json();
  await state("Standby");
  assert.match(await page.locator("#message").innerText(), /6\/7 photos · Missing waybill/);
  await page.getByRole("button", { name: "Review last parcel" }).click();
  const video = page.locator("#detail video");
  await video.waitFor();
  assert.equal(await video.getAttribute("src"), "/media/" + saved.id + "/video");
  assert.equal(await page.locator("#results .result").count(), 2);
  assert.equal(await page.getByRole("button", { name: "Jump to final scan" }).count(), 0);
  await video.evaluate((v) => v.play());
  await page.waitForFunction(() => document.querySelector("#detail video").currentTime > 0.2);
  console.log("Passed blank-field manual stop, matching-scan protection, 6/7 save summary and exact-ID review with duplicate tracking and prior filters.");
  const returnCode = "000-FICT-RETURN-A";
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByLabel("Return code", { exact: true }).fill(returnCode);
  await page.getByRole("button", { name: "Save return code" }).click();
  await page.getByText("Return code saved.", { exact: true }).waitFor();
  await page.reload();
  await ready();
  await page.locator("#libraryTab").click();
  await page.locator("#query").fill(returnCode);
  await page.waitForFunction(() => document.querySelector("#results").children.length === 1 &&
    document.querySelector("#resultHeading").textContent === "Matching parcels (1)");
  await page.locator("#results .result").filter({ hasText: tracking }).click();
  assert.equal(await page.locator("#detail video").getAttribute("src"), "/media/" + saved.id + "/video");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export parcel" }).click();
  const download = await downloadEvent;
  const zip = path.join(temp, "check.zip");
  await download.saveAs(zip);
  const verifyZip = [
    "import sys, sqlite3, zipfile",
    "from pathlib import Path",
    "root = Path(sys.argv[2])",
    "with sqlite3.connect(root / 'packing.sqlite3') as db:",
    "    folder, video = db.execute('SELECT folder, video FROM parcels WHERE id=?', (sys.argv[3],)).fetchone()",
    "with zipfile.ZipFile(sys.argv[1]) as z:",
    "    expected = {video, 'front.jpg', 'back.jpg', 'left-side.jpg', 'right-side.jpg', 'accessories.jpg', 'receipt.jpg'}",
    "    assert set(z.namelist()) == expected | {'parcel.txt'}",
    "    for name in expected: assert z.read(name) == (root / folder / name).read_bytes()",
    "    manifest = z.read('parcel.txt').decode()",
    "    for entry in sys.argv[4:]: assert entry in manifest, entry",
  ].join("\n");
  execFileSync("python", ["-B", "-c", verifyZip, zip, path.join(temp, "parcels"), saved.id,
    tracking, returnCode, "Missing photos: waybill", "Photos: 6/7"]);
  console.log("Passed persistent return lookup and downloaded ZIP with original video, six original JPEGs and manifest.");
}

async function main() {
  const check = process.argv[2];
  if (["desktop", "desktopFit", "desktopPopups", "desktopManagement"].includes(check)) return desktopCheck(check);
  const checks = { drafts, search, short, handsFree, manualReview, terms, stationFit, motion, management };
  assert.ok(Object.hasOwn(checks, check), "Choose a supported Chrome check.");
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "snap-wrap-check-"));
  const data = path.join(temp, "parcels");
  const serve = [
    "import sys, threading",
    "from pathlib import Path",
    "from recorder import RecorderServer, Handler, ParcelStore",
    "with RecorderServer(('127.0.0.1', 0), Handler) as server:",
    "    server.address = '127.0.0.1:%d' % server.server_port",
    "    server.origin = 'http://' + server.address",
    "    server.store = ParcelStore(Path(sys.argv[1]), desktop=False)",
    "    server.store.initialize()",
    "    server.write_lock = threading.Lock()",
    "    print(server.origin, flush=True)",
    "    server.serve_forever()",
  ].join("\n");
  server = spawn("python", ["-B", "-u", "-c", serve, data], {
    cwd: project, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.resume();
  try {
    const lines = createInterface({ input: server.stdout });
    [origin] = await Promise.race([
      once(lines, "line"),
      once(server, "exit").then(() => { throw Error("Test server exited."); }),
    ]);
    await launch(check === "terms" ? "first" : undefined);
    console.log("Google Chrome", await page.evaluate(() => navigator.userAgent), check);
    await checks[check]();
  } catch (error) {
    if (page && !page.isClosed()) console.error(await page.evaluate(() => import("/js/station.js").then(() => "", e => e.stack)), "Station:", await page.locator("#state").textContent(),
      await page.locator("#message").textContent(), "tracking:", await page.locator("#scan").inputValue());
    throw error;
  } finally {
    await browser?.close();
    if (server.exitCode === null && !server.killed) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}

async function desktopCheck(check) {
  const net = require("node:net");
  async function freePort() {
    const socket = net.createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    return port;
  }
  temp = await fs.mkdtemp(path.join(os.tmpdir(), "snap-wrap-desktop-"));
  const appPort = await freePort();
  const devPort = await freePort();
  const endpoint = "http://127.0.0.1:" + devPort;
  const exe = process.argv[3] || path.join(project, "dist", "SnapWrap", "SnapWrap.exe");
  const env = { ...process.env, SNAP_WRAP_HOME: temp, PACKING_PORT: String(appPort),
    PACKING_DATA_DIR: path.join(temp, "parcels"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + devPort };
  let app;
  async function openApp() {
    // Launch the GUI as a packer would. CloseMainWindow ignores hidden windows.
    app = spawn(exe, [], { env });
    const until = Date.now() + 60000;
    while (Date.now() < until && app.exitCode === null) {
      try {
        const tabs = await (await fetch(endpoint + "/json/list")).json();
        if (tabs.some(t => t.url === "http://127.0.0.1:" + appPort + "/")) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
    page = browser.contexts()[0].pages().find(p => p.url().startsWith("http://127.0.0.1:" + appPort));
    assert.ok(page, "Desktop window loaded the packing station");
    page.setDefaultTimeout(15000);
  }
  async function closeApp() {
    const exited = once(app, "exit");
    execFileSync("powershell", ["-NoProfile", "-Command",
      "if (-not (Get-Process -Id " + app.pid + ").CloseMainWindow()) { throw 'Window unavailable' }"]);
    await Promise.race([exited, new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(Error("Window did not close")), 10000);
      timeout.unref();
    })]);
  }
  try {
    await openApp();
    assert.ok(await page.locator("#acceptTerms").isDisabled());
    await page.locator("#agreeTerms").check();
    await page.locator("#acceptTerms").click();
    await ready();
    if (check === "desktopManagement") {
      await management();
      await closeApp();
      return;
    }
    if (check === "desktopPopups") {
      await page.locator("#settingsTab").click();
      await page.locator("#showTerms").click();
      await dismissPopups();
      await closeApp();
      console.log("Passed installed app backdrop dismissal and thumbnail focus return.");
      return;
    }
    if (check === "desktopFit") {
      await stationFit();
      await closeApp();
      console.log("Installed WebView2 station fits in all tested window sizes and recording states.");
      return;
    }
    await page.locator("#settingsTab").click();
    await page.locator("#themeLight").click();
    await page.locator("#stationTab").click();
    const second = spawn(exe, [], { env, windowsHide: true });
    assert.equal((await once(second, "exit"))[0], 0);
    await handsFree();
    await closeApp();
    await openApp();
    await ready();
    assert.ok(await page.locator("#termsDialog").isHidden());
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    await review("FICT-CAMERA-QR");
    await page.locator("#detail video").evaluate(v => v.play());
    await page.waitForFunction(() => document.querySelector("#detail video").currentTime > 0.2);
    await closeApp();
    console.log("Passed packaged WebView2 startup, second launch, terms persistence, close, reopen and saved evidence playback.");
  } catch (error) {
    console.error(await fs.readFile(path.join(temp, "desktop.log"), "utf8").catch(() => ""));
    throw error;
  } finally {
    if (app && app.exitCode === null) {
      const exited = once(app, "exit");
      app.kill();
      await exited;
    }
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
