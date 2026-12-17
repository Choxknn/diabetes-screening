const thaiDigitMap = { "๐":"0", "๑":"1", "๒":"2", "๓":"3", "๔":"4", "๕":"5", "๖":"6", "๗":"7", "๘":"8", "๙":"9" };

export function toWesternDigits(value) {
  return String(value || "").replace(/[๐-๙]/g, (digit) => thaiDigitMap[digit] || digit);
}

export function isValidThaiId(value) {
  const id = toWesternDigits(value).replace(/\D/g, "");
  if (!/^\d{13}$/.test(id)) return false;
  const sum = id.slice(0, 12).split("").reduce((total, digit, index) => total + Number(digit) * (13 - index), 0);
  return (11 - (sum % 11)) % 10 === Number(id[12]);
}

function sourceCanvas(source, maxDimension = 0) {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) throw new Error("ภาพจากกล้องยังไม่พร้อม");
  const scale = maxDimension ? Math.min(1, maxDimension / Math.max(width, height)) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, width, height, scaleX: canvas.width / width, scaleY: canvas.height / height };
}

function cropIdBand(cardCanvas) {
  const canvas = document.createElement("canvas");
  const x = Math.round(cardCanvas.width * 0.035);
  const y = Math.round(cardCanvas.height * 0.105);
  const width = Math.round(cardCanvas.width * 0.93);
  const height = Math.round(cardCanvas.height * 0.40);
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(cardCanvas, x, y, width, height, 0, 0, width, height);
  return canvas;
}

function makeOcrVariant(source, mode) {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = source.width * scale;
  canvas.height = source.height * scale;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = frame.data;
  const luminance = new Uint8Array(data.length / 4);
  let sum = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const value = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    luminance[p] = value;
    sum += value;
  }
  const mean = sum / luminance.length;
  const threshold = Math.max(115, Math.min(205, mean * 0.88));
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const value = mode === "binary"
      ? (luminance[p] < threshold ? 0 : 255)
      : Math.max(0, Math.min(255, (luminance[p] - mean) * 1.65 + 178));
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  context.putImageData(frame, 0, 0);
  return canvas;
}

function findValidCandidates(raw) {
  const digits = toWesternDigits(raw).replace(/\D/g, "");
  const found = new Set();
  for (let index = 0; index <= digits.length - 13; index++) {
    const candidate = digits.slice(index, index + 13);
    if (isValidThaiId(candidate)) found.add(candidate);
  }
  return Array.from(found);
}

let cvPromise = null;
export function preloadCardDetector() {
  return loadOpenCv();
}

async function loadOpenCv() {
  if (window.cv?.Mat) return window.cv;
  if (!cvPromise) {
    cvPromise = (async () => {
      let script = document.querySelector("script[data-screencare-opencv]");
      if (!script) {
        script = document.createElement("script");
        script.src = "https://docs.opencv.org/4.x/opencv.js";
        script.async = true;
        script.dataset.screencareOpencv = "true";
        document.head.appendChild(script);
      }
      const started = Date.now();
      while (Date.now() - started < 20000) {
        if (window.cv?.Mat) return window.cv;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      throw new Error("ระบบตรวจจับบัตรใช้เวลานานเกินไป");
    })().catch((error) => {
      cvPromise = null;
      throw error;
    });
  }
  return cvPromise;
}

function orderCardPoints(points) {
  const sum = (p) => p.x + p.y;
  const diff = (p) => p.x - p.y;
  const tl = points.reduce((a, b) => sum(a) < sum(b) ? a : b);
  const br = points.reduce((a, b) => sum(a) > sum(b) ? a : b);
  const tr = points.reduce((a, b) => diff(a) > diff(b) ? a : b);
  const bl = points.reduce((a, b) => diff(a) < diff(b) ? a : b);
  return [tl, tr, br, bl];
}

export async function detectAndRectifyThaiIdCard(source, options = {}) {
  const { rectify = true, maxDimension = 720 } = options;
  const cv = await loadOpenCv();
  const frame = sourceCanvas(source, maxDimension);
  const input = cv.imread(frame.canvas);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  let best = null;
  let bestArea = 0;
  try {
    cv.cvtColor(input, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 55, 160);
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel);
    kernel.delete();
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    const frameArea = frame.canvas.width * frame.canvas.height;
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      const perimeter = cv.arcLength(contour, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(contour, approx, 0.025 * perimeter, true);
      if (approx.rows === 4 && cv.isContourConvex(approx)) {
        const rect = cv.boundingRect(approx);
        const ratio = rect.width > rect.height ? rect.width / rect.height : rect.height / rect.width;
        const area = cv.contourArea(approx);
        if (ratio > 1.35 && ratio < 1.90 && area > frameArea * 0.045 && area > bestArea) {
          const coordinates = approx.data32S;
          const points = [];
          for (let p = 0; p < 4; p++) {
            points.push({
              x: coordinates[p * 2] / frame.scaleX,
              y: coordinates[p * 2 + 1] / frame.scaleY
            });
          }
          best = orderCardPoints(points);
          bestArea = area;
        }
      }
      approx.delete();
      contour.delete();
    }
  } finally {
    input.delete();
    gray.delete();
    blurred.delete();
    edges.delete();
    contours.delete();
    hierarchy.delete();
  }

  if (!best) return { found: false };
  if (!rectify) {
    return { found: true, points: best, areaRatio: bestArea / (frame.canvas.width * frame.canvas.height) };
  }
  const canvas = await rectifyThaiIdCard(source, best);
  return { found: true, points: best, canvas, areaRatio: bestArea / (frame.canvas.width * frame.canvas.height) };
}

export async function rectifyThaiIdCard(source, points) {
  const cv = await loadOpenCv();
  const frame = sourceCanvas(source);
  const input = cv.imread(frame.canvas);
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, points.flatMap((point) => [point.x, point.y]));
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, 1500, 0, 1500, 945, 0, 945]);
  const transform = cv.getPerspectiveTransform(srcPts, dstPts);
  const warped = new cv.Mat();
  try {
    cv.warpPerspective(input, warped, transform, new cv.Size(1500, 945), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    const canvas = document.createElement("canvas");
    canvas.width = 1500;
    canvas.height = 945;
    cv.imshow(canvas, warped);
    return canvas;
  } finally {
    input.delete();
    srcPts.delete();
    dstPts.delete();
    transform.delete();
    warped.delete();
  }
}

let tesseractModulePromise = null;
let idWorkerPromise = null;
let activeOcrProgress = () => {};

async function getIdWorker() {
  if (!idWorkerPromise) {
    idWorkerPromise = (async () => {
      if (!tesseractModulePromise) {
        tesseractModulePromise = import("https://esm.sh/tesseract.js@5.1.1");
      }
      const Tesseract = await tesseractModulePromise;
      const worker = await Tesseract.createWorker("eng", 1, {
        logger: (info) => {
          if (info.status === "recognizing text") {
            activeOcrProgress("กำลังอ่านเลขบัตร " + Math.round((info.progress || 0) * 100) + "%");
          }
        }
      });
      await worker.setParameters({
        tessedit_char_whitelist: "0123456789",
        tessedit_pageseg_mode: "7",
        preserve_interword_spaces: "1"
      });
      return worker;
    })().catch((error) => {
      idWorkerPromise = null;
      throw error;
    });
  }
  return idWorkerPromise;
}

export async function preloadThaiIdOcr(onProgress = () => {}) {
  activeOcrProgress = onProgress;
  await getIdWorker();
  activeOcrProgress = () => {};
  return true;
}

export async function recognizeThaiIdCard(source, onProgress = () => {}, options = {}) {
  activeOcrProgress = onProgress;
  let card = null;
  let cardDetected = false;
  try {
    if (options.points?.length === 4) {
      card = await rectifyThaiIdCard(source, options.points);
      cardDetected = true;
    } else {
      const located = await detectAndRectifyThaiIdCard(source, { rectify: true });
      if (located.found) {
        card = located.canvas;
        cardDetected = true;
      }
    }
  } catch (_error) {}
  if (!card) {
    const fallback = sourceCanvas(source);
    const canvas = document.createElement("canvas");
    const ratio = 1.586;
    let cropWidth = fallback.width * 0.94;
    let cropHeight = cropWidth / ratio;
    if (cropHeight > fallback.height * 0.90) {
      cropHeight = fallback.height * 0.90;
      cropWidth = cropHeight * ratio;
    }
    const x = (fallback.width - cropWidth) / 2;
    const y = (fallback.height - cropHeight) / 2;
    canvas.width = 1500;
    canvas.height = Math.round(canvas.width / ratio);
    canvas.getContext("2d", { willReadFrequently: true }).drawImage(
      fallback.canvas, x, y, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height
    );
    card = canvas;
  }

  const idBand = cropIdBand(card);
  const worker = await getIdWorker();
  const firstVariant = makeOcrVariant(idBand, "contrast");
  const firstResult = await worker.recognize(firstVariant);
  const firstCandidates = findValidCandidates(firstResult.data.text || "");
  const firstConfidence = Number(firstResult.data.confidence || 0);
  let secondResult = null;
  let secondCandidates = [];

  // High-confidence valid IDs can pass after one OCR pass; uncertain reads get an independent thresholded pass.
  if (firstCandidates.length !== 1 || firstConfidence < 90) {
    const secondVariant = makeOcrVariant(idBand, "binary");
    secondResult = await worker.recognize(secondVariant);
    secondCandidates = findValidCandidates(secondResult.data.text || "");
  }

  let nationalId = "";
  let suggestion = "";
  if (firstCandidates.length === 1 && secondCandidates.length === 1 && firstCandidates[0] === secondCandidates[0]) {
    nationalId = firstCandidates[0];
  } else if (firstCandidates.length === 1 && secondCandidates.length === 0 && firstConfidence >= 90) {
    nationalId = firstCandidates[0];
  } else {
    const all = [...new Set([...firstCandidates, ...secondCandidates])];
    if (all.length === 1) suggestion = all[0];
  }

  activeOcrProgress = () => {};
  return {
    nationalId,
    suggestion,
    confidence: Math.max(firstConfidence, Number(secondResult?.data?.confidence || 0)),
    votes: nationalId ? (secondCandidates.includes(nationalId) ? 2 : 1) : 0,
    ocrText: toWesternDigits(firstResult.data.text || ""),
    textConfidence: 0,
    cardDetected
  };
}
