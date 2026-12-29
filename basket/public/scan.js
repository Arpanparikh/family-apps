'use strict';
// Reading files: PDF or photo in, lines of text out. Everything happens on this device.
// The libraries are big, so they are only loaded the first time they're needed.

const Scan = (() => {
  const MAX_MB = 30;
  const MAX_PAGES = 20;
  const MAX_PICTURE_PAGES = 8;
  let stopped = false;
  let ocr = null;

  const check = () => { if (stopped) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { s.remove(); reject(new Error("Couldn't load the receipt reader. Check your connection to Basket.")); };
      document.head.append(s);
    });
  }

  // Words with positions -> lines of text, top to bottom. An empty line marks a visible gap.
  function toLines(words) {
    const rows = [];
    for (const w of [...words].sort((a, b) => a.y - b.y)) {
      const row = rows.find((r) => Math.abs(r.y - w.y) < Math.min(r.h, w.h) * 0.5);
      if (row) {
        row.words.push(w);
        row.y += (w.y - row.y) / row.words.length;
      } else rows.push({ y: w.y, h: w.h, words: [w] });
    }
    rows.sort((a, b) => a.y - b.y);
    const lines = [];
    rows.forEach((r, i) => {
      if (i && r.y - rows[i - 1].y > 2.2 * Math.max(r.h, rows[i - 1].h)) lines.push('');
      lines.push(r.words.sort((a, b) => a.x - b.x).map((w) => w.text).join(' '));
    });
    return lines;
  }

  // ---------- pictures ----------

  async function startOcr() {
    if (ocr) return ocr;
    if (!window.Tesseract) await loadScript('/vendor/tesseract/tesseract.min.js');
    const base = location.origin + '/vendor/tesseract';
    const worker = await Tesseract.createWorker('eng', 1, {
      workerPath: base + '/worker.min.js',
      corePath: base + '/tesseract-core-simd-lstm.wasm.js',
      langPath: base,
      workerBlobURL: false,
      logger: (m) => { if (m.status === 'recognizing text') ocr?.onProgress?.(m.progress); },
      errorHandler: () => {},
    });
    ocr = { worker, onProgress: null };
    return ocr;
  }

  async function readCanvas(canvas, layout, onProgress) {
    const engine = await startOcr();
    check();
    engine.onProgress = onProgress;
    await engine.worker.setParameters({ tessedit_pageseg_mode: layout, preserve_interword_spaces: '1' });
    // cancelling ends the worker, which would leave this waiting forever
    const stop = new Promise((_, reject) => { engine.cancel = () => reject(Object.assign(new Error('Cancelled'), { cancelled: true })); });
    const { data } = await Promise.race([engine.worker.recognize(canvas, { rotateAuto: true }, { blocks: true, text: false }), stop]);
    const words = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
      for (const w of l.words) {
        // drop smudges, but never a digit or decimal point: receipts space those out and they score low
        if (!w.text.trim() || (w.confidence < 30 && !/\d|^[.,]$/.test(w.text))) continue;
        // use the line's height and its slope, so a slightly tilted photo still gives straight rows
        const { x0, y0, x1, y1 } = l.baseline;
        const slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
        words.push({ text: w.text, x: w.bbox.x0, slope, weight: x1 - x0, base: y0 + slope * (w.bbox.x0 - x0), h: l.bbox.y1 - l.bbox.y0 });
      }
    }
    // the longest lines know the tilt best
    const long = [...words].sort((a, b) => b.weight - a.weight).slice(0, Math.ceil(words.length / 3)).map((w) => w.slope).sort((a, b) => a - b);
    const tilt = long[Math.floor(long.length / 2)] || 0;
    const heights = words.map((w) => w.h).sort((a, b) => a - b);
    const usual = heights[Math.floor(heights.length / 2)] || 1;
    return toLines(words.map((w) => ({ text: w.text, x: w.x, y: w.base - tilt * w.x, h: Math.min(w.h, usual * 1.3) })));
  }

  function newCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.round(w);
    c.height = Math.round(h);
    return c;
  }

  // Even out shadows and lighting: divide every pixel by the brightness around it
  function flattenLight(canvas) {
    const { width: w, height: h } = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const cell = Math.max(8, Math.round(Math.max(w, h) / 60));
    const sw = Math.ceil(w / cell), sh = Math.ceil(h / cell);
    const img = ctx.getImageData(0, 0, w, h);
    const px = img.data;
    const gray = new Uint8ClampedArray(w * h);
    const paper = new Float32Array(sw * sh);
    for (let i = 0; i < gray.length; i++) gray[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
    // the paper's brightness in each cell is its 80% brightest pixel
    for (let cy = 0; cy < sh; cy++) for (let cx = 0; cx < sw; cx++) {
      const hist = new Uint32Array(256);
      let n = 0;
      for (let y = cy * cell; y < Math.min(h, (cy + 1) * cell); y += 2) for (let x = cx * cell; x < Math.min(w, (cx + 1) * cell); x += 2) { hist[gray[y * w + x]]++; n++; }
      let left = n * 0.2, v = 255;
      while (v > 0 && (left -= hist[v]) > 0) v--;
      paper[cy * sw + cx] = Math.max(40, v);
    }
    for (let y = 0; y < h; y++) {
      const fy = Math.min(sh - 1, Math.max(0, y / cell - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(sw - 1, Math.max(0, x / cell - 0.5)), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
        const bg = (paper[y0 * sw + x0] * (1 - tx) + paper[y0 * sw + x1] * tx) * (1 - ty) + (paper[y1 * sw + x0] * (1 - tx) + paper[y1 * sw + x1] * tx) * ty;
        const i = (y * w + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = (gray[y * w + x] / bg) * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  async function readPhoto(file, understood, onProgress) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode().catch(() => { throw new Error("This picture can't be opened. Try a JPG or PNG, or take a new photo."); });
      const long = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = Math.min(2, Math.max(Math.min(1, 3000 / long), 1600 / long));
      const canvas = newCanvas(img.naturalWidth * scale, img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      flattenLight(canvas);
      // Read it as one block of text. If the amounts don't add up, try two other ways and keep the best.
      let best = null;
      const layouts = ['6', '4', '11'];
      for (const [i, layout] of layouts.entries()) {
        const lines = await readCanvas(canvas, layout, (p) => onProgress((i + p) / layouts.length));
        const result = understood(lines);
        const score = (result.balanced ? 1000 : 0) + result.items.length + (result.total !== null ? 0.5 : 0);
        if (!best || score > best.score) best = { score, lines };
        if (result.balanced) break;
      }
      return best.lines;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ---------- PDFs ----------

  // Product photos and logos only add stray letters. A scanned page is one big picture, so that stays.
  function leaveOutPictures(ctx) {
    const draw = ctx.drawImage;
    ctx.drawImage = function (img, ...box) {
      const [w, h] = box.length === 8 ? box.slice(6) : box.length === 4 ? box.slice(2) : [img.width, img.height];
      const t = this.getTransform();
      const wide = Math.abs(w) * Math.hypot(t.a, t.b), high = Math.abs(h) * Math.hypot(t.c, t.d);
      if (wide > 90 && high > 90 && wide < this.canvas.width / 2) return;
      draw.call(this, img, ...box);
    };
  }

  async function readPdf(file, understood, onProgress) {
    const lib = await import('/vendor/pdfjs/pdf.min.mjs').catch(() => { throw new Error("Couldn't load the PDF reader. Check your connection to Basket."); });
    lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    const task = lib.getDocument({ data: await file.arrayBuffer(), wasmUrl: '/vendor/pdfjs/wasm/', standardFontDataUrl: '/vendor/pdfjs/fonts/' });
    try {
      const pdf = await task.promise.catch((err) => {
        throw new Error(err.name === 'PasswordException' ? 'This PDF has a password. Save a copy without one and try again.' : "This PDF can't be opened. It may be damaged.");
      });
      const pages = Math.min(pdf.numPages, MAX_PAGES);
      const lines = [];
      for (let n = 1; n <= pages; n++) {
        check();
        const { items } = await (await pdf.getPage(n)).getTextContent();
        lines.push(...toLines(items.filter((i) => i.str?.trim()).map((i) => ({
          text: i.str.trim(), x: i.transform[4], y: -i.transform[5], h: i.height || Math.abs(i.transform[3]) || 10,
        }))), '');
      }
      if (understood(lines).items.length) return lines;

      // No usable text ("Print to PDF" often stores letters as shapes): read the pages as pictures
      const seen = [];
      const count = Math.min(pages, MAX_PICTURE_PAGES);
      for (let n = 1; n <= count; n++) {
        check();
        const page = await pdf.getPage(n);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, 2200 / size.width, 4000 / size.height) });
        const canvas = newCanvas(viewport.width, viewport.height);
        const ctx = canvas.getContext('2d');
        leaveOutPictures(ctx);
        await page.render({ canvas, canvasContext: ctx, viewport, background: '#fff' }).promise;
        seen.push(...await readCanvas(canvas, '11', (p) => onProgress((n - 1 + p) / count)), '');
        canvas.width = canvas.height = 0; // phones are short of memory
        if (understood(seen).balanced) break; // the rest is small print
      }
      return seen;
    } finally {
      task.destroy();
    }
  }

  // files -> lines. `understood(lines)` is the parser, used to see when enough has been read.
  async function read(files, understood, onProgress) {
    stopped = false;
    const lines = [];
    try {
      for (const [i, file] of files.entries()) {
        check();
        if (file.size > MAX_MB * 1024 * 1024) throw new Error(`This file is too big (over ${MAX_MB} MB).`);
        const step = (p) => onProgress((i + p) / files.length);
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        lines.push(...(isPdf ? await readPdf(file, understood, step) : await readPhoto(file, understood, step)), '');
      }
      check();
      return lines;
    } finally {
      await close();
    }
  }

  // The reader uses a lot of memory, so it doesn't stay around
  async function close() {
    const engine = ocr;
    ocr = null;
    await engine?.worker.terminate().catch(() => {});
  }

  function cancel() {
    stopped = true;
    ocr?.cancel?.();
  }

  return { read, cancel };
})();
