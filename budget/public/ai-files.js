// Makes photos and PDFs ready to send to Gemini: photos are made smaller first, and lose their hidden
// details, like where they were taken.

const MAX_TOTAL = 1100000; // bytes, all files together
const MAX_FILES = 6;

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.onerror = () => reject(new Error("This file can't be opened."));
  reader.readAsDataURL(blob);
});
export const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

async function shrink(file, room) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("This picture can't be opened. Try a JPG or PNG, or take a new photo."); });
    for (let long = 2400; long >= 900; long *= 0.8) {
      const scale = Math.min(1, long / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; // see-through parts would turn black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((done) => { canvas.toBlob(done, 'image/jpeg', 0.8); });
      if (blob && blob.size <= room) return blob;
    }
    throw new Error('These pictures are too big together. Try fewer.');
  } finally { URL.revokeObjectURL(url); }
}

export async function prepareFiles(list) {
  const files = [...list];
  if (files.length > MAX_FILES) throw new Error(`Choose up to ${MAX_FILES} files.`);
  const out = [];
  for (const file of files) {
    const room = MAX_TOTAL / files.length;
    if (isPdf(file)) {
      if (file.size > room) throw new Error('This PDF is too big for Gemini.');
      out.push({ type: 'application/pdf', data: await toBase64(file) });
    } else out.push({ type: 'image/jpeg', data: await toBase64(await shrink(file, room)) });
  }
  return out;
}
