let decoderLoad;
function loadDecoder() {
  if (!decoderLoad) {
    decoderLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/vendor/zxing-0.21.3.min.js";
      script.onload = resolve;
      script.onerror = () =>
        reject(
          Error("Scan tools could not load. Refresh the packing station."),
        );
      document.head.append(script);
    }).catch((error) => {
      decoderLoad = null;
      throw error;
    });
  }
  return decoderLoad;
}

function canvasBitmap(canvas) {
  const { BinaryBitmap, HybridBinarizer, HTMLCanvasElementLuminanceSource } = window.ZXing;
  return new BinaryBitmap(
    new HybridBinarizer(new HTMLCanvasElementLuminanceSource(canvas)),
  );
}

function readCanvas(canvas) {
  const { MultiFormatReader, DecodeHintType } = window.ZXing;
  return new MultiFormatReader().decode(canvasBitmap(canvas), new Map([[DecodeHintType.TRY_HARDER, true]]));
}

function readPreview(canvas) {
  const { MultiFormatReader, Code128Reader, NotFoundException } = window.ZXing;
  const bitmap = canvasBitmap(canvas);
  try {
    return new MultiFormatReader().decode(bitmap);
  } catch (error) {
    if (!(error instanceof NotFoundException)) throw error;
  }
  // A dark packing table or text before the white label margin can hide the
  // Code 128 start pattern. Retry at quiet zones across several preview rows.
  const matrix = bitmap.getBlackMatrix();
  const reader = new Code128Reader();
  for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const y = Math.floor(canvas.height * fraction);
    const row = matrix.getRow(y);
    let cleared = 0;
    for (let mark = row.getNextSet(0); mark < canvas.width;) {
      const gap = row.getNextUnset(mark);
      mark = row.getNextSet(gap);
      if (mark === canvas.width || mark - gap < 12) continue;
      for (; cleared < gap; cleared++) {
        if (row.get(cleared)) row.flip(cleared);
      }
      try {
        return reader.decodeRow(y, row);
      } catch (error) {
        if (!(error instanceof window.ZXing.Exception)) throw error;
      }
    }
  }
  throw new NotFoundException();
}

function readLabel(canvas) {
  try {
    return readCanvas(canvas);
  } catch (originalError) {
    // Printed rules and nearby text can interfere with full-page binarization.
    // Retry overlapping horizontal bands with clear margins around the bars.
    const inset = Math.floor(canvas.width * 0.025);
    const width = canvas.width - 2 * inset;
    const height = Math.max(1, Math.ceil(canvas.height / 12));
    const padding = 24;
    const band = document.createElement("canvas");
    band.width = width + 2 * padding;
    band.height = height + 2 * padding;
    const ctx = band.getContext("2d");
    ctx.fillStyle = "white";
    for (let y = 0; y < canvas.height; y += Math.max(1, Math.floor(height / 2))) {
      ctx.fillRect(0, 0, band.width, band.height);
      ctx.drawImage(canvas, inset, y, width, height, padding, padding, width, height);
      try {
        return readCanvas(band);
      } catch (error) {
        if (!(error instanceof window.ZXing.NotFoundException)) throw error;
      }
    }
    throw originalError;
  }
}

export async function decodeWaybill(src) {
  await loadDecoder();
  const photo = new Image();
  photo.src = src;
  await photo.decode();
  const scale = Math.min(
    1,
    2400 / Math.max(photo.naturalWidth, photo.naturalHeight),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
  canvas.getContext("2d").drawImage(photo, 0, 0, canvas.width, canvas.height);
  return trackingCode(readLabel(canvas));
}

function trackingCode(result) {
  const value = result.getText();
  if (!value || value.length > 180 || /[\r\n]/.test(value)) {
    throw Error(
      "This code does not fit the tracking field. Try the printed outbound barcode.",
    );
  }
  return {
    value,
    isUpc: result.getBarcodeFormat() === window.ZXing.BarcodeFormat.UPC_A,
  };
}

// Remember codes until the view clears. Alternating reads of two barcodes
// printed on one waybill must not turn its first presentation into a stop.
export function watchWaybills(video, canScan, onCode, onError) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const held = new Set();
  let candidate = "", misses = 0;
  let reading = false, frameTime = -1, retryAfter = 0;

  function hold(value) {
    held.add(value);
    candidate = "";
    misses = 0;
  }

  setInterval(async () => {
    if (reading) return;
    if (!canScan() || video.readyState < 2 || video.paused) {
      candidate = "";
      misses = 0;
      return;
    }
    if (video.currentTime === frameTime || performance.now() < retryAfter) return;
    reading = true;
    try {
      await loadDecoder();
      if (!canScan() || video.readyState < 2) return;
      frameTime = video.currentTime;
      const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const scannedAt = performance.now();
      let frame;
      if (candidate && !held.has(candidate)) {
        const original = document.createElement("canvas");
        original.width = video.videoWidth;
        original.height = video.videoHeight;
        original.getContext("2d").drawImage(video, 0, 0);
        frame = { canvas: original, capturedAt: new Date() };
      }
      ctx.drawImage(frame?.canvas || video, 0, 0, width, height);
      const code = trackingCode(readPreview(canvas));
      misses = 0;
      if (!held.has(code.value) && code.value === candidate) {
        hold(code.value);
        onCode(code, scannedAt, frame);
      } else {
        candidate = code.value;
      }
    } catch (error) {
      candidate = "";
      if (window.ZXing && error instanceof window.ZXing.NotFoundException) {
        if (++misses >= 4) held.clear();
      } else {
        retryAfter = performance.now() + 5000;
        onError(error);
      }
    } finally {
      reading = false;
    }
  }, 350);
  return { hold, isHeld: (value) => held.has(value) };
}
