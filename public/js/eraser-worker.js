// Erases cards off the main thread, so taps and scrolling stay smooth.
import { eraseCard } from './eraser.js';

self.onmessage = async ({ data: { id, url, kind, opts } }) => {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const image = await createImageBitmap(await res.blob());
    const canvas = new OffscreenCanvas(500, 700);
    if (!eraseCard(image, canvas, kind, opts)) throw new Error('unreadable image');
    image.close();
    const bitmap = canvas.transferToImageBitmap();
    self.postMessage({ id, bitmap }, [bitmap]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
