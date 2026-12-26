/**
 * Makes a photo ready for the app: at most 1600 px, JPEG, about 300 KB or
 * less. Drawing it again also removes what a phone hides in a photo (the
 * place where it was taken). Throws when the browser can't read the file.
 */
const MAX_SIDE = 1600;
const GOAL = 300 * 1024;
/** The storage refuses more than 1 MB. */
const LIMIT = 1024 * 1024;

export async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    let side = MAX_SIDE;
    let best = null;
    for (const quality of [0.82, 0.7, 0.6, 0.6, 0.6]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const c = canvas.getContext('2d');
      c.fillStyle = '#fff'; // a see-through PNG gets a white background
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      best = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
      if (best && best.size <= GOAL) return best;
      if (quality === 0.6) side = Math.round(side * 0.8);
    }
    if (!best || best.size > LIMIT) throw new Error('too big');
    return best;
  } finally {
    bitmap.close?.();
  }
}
