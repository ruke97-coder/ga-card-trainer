// Erased card pictures: made in a background worker when the phone supports it,
// kept for a few cards so the next step and the next card appear at once.
import { eraseCard } from './eraser.js';

const KEEP = 6; // about 1.4 MB each
const made = new Map(); // key -> { promise, value }
const waiting = new Map(); // worker job id -> resolve
let worker = null;
let nextId = 1;

function dropWorker() {
  worker?.terminate();
  worker = false; // don't try again
  for (const resolve of waiting.values()) resolve(null);
  waiting.clear();
}

function getWorker() {
  if (worker !== null) return worker;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (worker = false);
  try {
    worker = new Worker(new URL('./eraser-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data.bitmap || null); waiting.delete(data.id); };
    worker.onerror = dropWorker;
  } catch { worker = false; }
  return worker;
}

const inWorker = (url, kind, opts) => new Promise((resolve) => {
  const w = getWorker();
  if (!w) { resolve(null); return; }
  const id = nextId++;
  waiting.set(id, resolve);
  w.postMessage({ id, url, kind, opts });
});

// Without a worker, or if it failed: load and erase here.
const onPage = (url, kind, opts) => new Promise((resolve) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const canvas = document.createElement('canvas');
    resolve(eraseCard(img, canvas, kind, opts) ? canvas : 'fallback');
  };
  img.onerror = () => resolve('missing');
  img.src = url;
});

const keyOf = (url, kind, o) => [url, kind, o.fullArt ? 1 : 0, o.keepName ? 1 : 0].join('|');

// Resolves to something drawable, or 'fallback' (pixels can't be read) or 'missing'.
export function erased(url, kind, opts) {
  const key = keyOf(url, kind, opts);
  let job = made.get(key);
  if (job) { made.delete(key); made.set(key, job); return job.promise; } // now the newest
  job = { value: null };
  job.promise = inWorker(url, kind, opts).then((r) => r || onPage(url, kind, opts)).then((r) => {
    if (typeof r === 'string') made.delete(key); // try again next time
    else job.value = r;
    return r;
  });
  made.set(key, job);
  while (made.size > KEEP) made.delete(made.keys().next().value);
  return job.promise;
}

// The picture if it's ready now, else null.
export const erasedNow = (url, kind, opts) => made.get(keyOf(url, kind, opts))?.value || null;
