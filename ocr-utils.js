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

function canvasOf(source) {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) throw new Error("ภาพจากกล้องยังไม่พร้อม");
  const ratio = 1.586;
  let cropWidth = width * 0.94;
  let cropHeight = cropWidth / ratio;
  if (cropHeight > height * 0.90) {
    cropHeight = height * 0.90;
    cropWidth = cropHeight * ratio;
  }
  const sx = (width - cropWidth) / 2;
  const sy = (height - cropHeight) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = Math.round(canvas.width / ratio);
  canvas.getContext("2d", { willReadFrequently: true }).drawImage(
    source, sx, sy, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height
  );
  return canvas;
}

function cropIdBand(cardCanvas) {
  const canvas = document.createElement("canvas");
  const x = Math.round(cardCanvas.width * 0.035);
  const y = Math.round(cardCanvas.height * 0.105);
  const width = Math.round(cardCanvas.width * 0.93);
  const height = Math.round(cardCanvas.height * 0.40);
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(cardCanvas, x, y, width, height, 0, 0, width, height);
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
  let sum = 0;
  const luminance = new Uint8Array(data.length / 4);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const value = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    luminance[p] = value;
    sum += value;
  }
  const mean = sum / luminance.length;
  const threshold = Math.max(115, Math.min(205, mean * 0.88));
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    let value = luminance[p];
    if (mode === "binary") value = value < threshold ? 0 : 255;
    else value = Math.max(0, Math.min(255, (value - mean) * 1.65 + 178));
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

let cvPromise;
function loadOpenCv() {
  if (window.cv?.Mat) return Promise.resolve(window.cv);
  if (!cvPromise) cvPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://docs.opencv.org/4.x/opencv.js";
    script.async = true;
    script.onload = () => {
      const ready = () => {
        if (window.cv?.Mat) resolve(window.cv);
        else setTimeout(ready, 50);
      };
      ready();
    };
    script.onerror = () => reject(new Error("โหลดระบบตรวจจับขอบบัตรไม่สำเร็จ"));
    document.head.appendChild(script);
    setTimeout(() => reject(new Error("ระบบตรวจจับบัตรใช้เวลานานเกินไป")), 25000);
  });
  return cvPromise;
}

export async function detectAndRectifyThaiIdCard(source) {
  const cv = await loadOpenCv();
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) return { found: false };
  const input = cv.imread(source);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  let best = null;
  try {
    cv.cvtColor(input, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 55, 160);
    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel);
    kernel.delete();
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    let bestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      const perimeter = cv.arcLength(contour, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(contour, approx, 0.025 * perimeter, true);
      if (approx.rows === 4 && cv.isContourConvex(approx)) {
        const rect = cv.boundingRect(approx);
        const ratio = rect.width > rect.height ? rect.width / rect.height : rect.height / rect.width;
        const area = cv.contourArea(approx);
        const frameArea = width * height;
        if (ratio > 1.35 && ratio < 1.90 && area > frameArea * 0.055 && area > bestArea) {
          const pts = [];
          const coordinates = approx.data32S;
          for (let p = 0; p < 4; p++) pts.push({ x: coordinates[p * 2], y: coordinates[p * 2 + 1] });
          best = orderCardPoints(pts);
          bestArea = area;
        }
      }
      approx.delete();
      contour.delete();
    }
    if (!best) return { found: false };
    const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, best.flatMap(p => [p.x, p.y]));
    const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0,0,1500,0,1500,945,0,945]);
    const transform = cv.getPerspectiveTransform(srcPts, dstPts);
    const warped = new cv.Mat();
    cv.warpPerspective(input, warped, transform, new cv.Size(1500, 945), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    const canvas = document.createElement("canvas");
    canvas.width = 1500; canvas.height = 945;
    cv.imshow(canvas, warped);
    srcPts.delete(); dstPts.delete(); transform.delete(); warped.delete();
    return { found: true, points: best, canvas, areaRatio: bestArea / frameArea };
  } finally {
    input.delete(); gray.delete(); blurred.delete(); edges.delete(); contours.delete(); hierarchy.delete();
  }
}

function orderCardPoints(points) {
  const sum = p => p.x + p.y;
  const diff = p => p.x - p.y;
  const tl = points.reduce((a,b)=>sum(a)<sum(b)?a:b);
  const br = points.reduce((a,b)=>sum(a)>sum(b)?a:b);
  const tr = points.reduce((a,b)=>diff(a)>diff(b)?a:b);
  const bl = points.reduce((a,b)=>diff(a)<diff(b)?a:b);
  return [tl,tr,br,bl];
}

export async function recognizeThaiIdCard(source, onProgress = () => {}) {
  const Tesseract = await import("https://esm.sh/tesseract.js@5.1.1");
  let card;
  let cardDetected = false;
  try {
    const located = await detectAndRectifyThaiIdCard(source);
    if (located.found) { card = located.canvas; cardDetected = true; }
  } catch (_error) {}
  if (!card) card = canvasOf(source);
  const idBand = cropIdBand(card);
  const variants = [makeOcrVariant(idBand, "contrast"), makeOcrVariant(idBand, "binary")];
  const results = [];
  const idWorker = await Tesseract.createWorker("eng", 1, {
    logger: (info) => {
      if (info.status === "recognizing text") onProgress("กำลังอ่านเลขบัตร " + Math.round((info.progress || 0) * 100) + "%");
    }
  });
  try {
    await idWorker.setParameters({
      tessedit_char_whitelist: "0123456789",
      tessedit_pageseg_mode: "7",
      preserve_interword_spaces: "1"
    });
    for (const variant of variants) {
      const result = await idWorker.recognize(variant);
      results.push({
        candidates: findValidCandidates(result.data.text || ""),
        confidence: Number(result.data.confidence || 0),
        text: result.data.text || ""
      });
    }
  } finally {
    await idWorker.terminate();
  }

  const candidateVotes = new Map();
  for (const result of results) {
    for (const candidate of result.candidates) {
      const current = candidateVotes.get(candidate) || { votes: 0, confidence: 0 };
      current.votes += 1;
      current.confidence = Math.max(current.confidence, result.confidence);
      candidateVotes.set(candidate, current);
    }
  }
  const ranked = Array.from(candidateVotes.entries()).sort((a, b) => b[1].votes - a[1].votes || b[1].confidence - a[1].confidence);
  const unique = ranked.length === 1 ? ranked[0] : null;
  const accepted = unique && (unique[1].votes >= 2 || unique[1].confidence >= 88);
  const suggestion = unique && unique[1].confidence >= 62 ? unique[0] : "";

  onProgress("กำลังอ่านข้อความบนบัตรเพื่อให้ตรวจเทียบ...");
  let ocrText = "";
  let textConfidence = 0;
  const thaiWorker = await Tesseract.createWorker("tha+eng", 1, {
    logger: (info) => {
      if (info.status === "recognizing text") onProgress("กำลังอ่านข้อความภาษาไทย " + Math.round((info.progress || 0) * 100) + "%");
    }
  });
  try {
    await thaiWorker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    const textCanvas = makeOcrVariant(card, "contrast");
    const result = await thaiWorker.recognize(textCanvas);
    ocrText = toWesternDigits(result.data.text || "");
    textConfidence = Number(result.data.confidence || 0);
  } finally {
    await thaiWorker.terminate();
  }

  return {
    nationalId: accepted ? unique[0] : "",
    suggestion: accepted ? "" : (suggestion || ""),
    confidence: unique ? unique[1].confidence : Math.max(0, ...results.map((item) => item.confidence)),
    votes: unique ? unique[1].votes : 0,
    ocrText,
    textConfidence,
    cardDetected
  };
}
