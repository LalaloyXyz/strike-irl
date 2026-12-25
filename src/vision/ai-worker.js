// REAL ARENA — Dedicated Off-Main-Thread AI Web Worker
// Runs TensorFlow.js WebGL + COCO-SSD (lite_mobilenet_v2) completely off the UI thread
// so camera viewfinder, 60 FPS weapon viewmodel, gyro tracking & fire button NEVER freeze!

let model = null;
let ready = false;
let scratchCanvas = null;
let scratchCtx = null;

function hasWorkerWebGL() {
  try {
    if (typeof OffscreenCanvas === 'undefined') return false;
    const c = new OffscreenCanvas(2, 2);
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

async function initWorkerAI() {
  if (!hasWorkerWebGL()) {
    self.postMessage({ type: 'FALLBACK_MAIN', reason: 'no-worker-webgl' });
    return;
  }

  try {
    importScripts(
      'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
      'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'
    );

    if (!self.tf || !self.cocoSsd) {
      self.postMessage({ type: 'FALLBACK_MAIN', reason: 'cdn-unavailable' });
      return;
    }

    await self.tf.setBackend('webgl');
    await self.tf.ready();

    try {
      model = await self.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    } catch {
      model = await self.cocoSsd.load({ base: 'mobilenet_v2' });
    }

    // Pre-warm WebGL shaders inside the worker (0ms main-thread block!)
    scratchCanvas = new OffscreenCanvas(160, 120);
    scratchCtx = scratchCanvas.getContext('2d');
    if (scratchCtx) {
      scratchCtx.fillStyle = '#000';
      scratchCtx.fillRect(0, 0, 160, 120);
      await model.detect(scratchCanvas, 1, 0.5);
    }

    ready = true;
    self.postMessage({ type: 'READY', backend: self.tf.getBackend() });
  } catch (err) {
    self.postMessage({
      type: 'FALLBACK_MAIN',
      reason: err?.message || 'worker-init-failed',
    });
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'INIT') {
    await initWorkerAI();
    return;
  }

  if (msg.type === 'FRAME') {
    const { bitmap, srcW, srcH, canvasW, canvasH, mirrored, reqId } = msg;
    if (!ready || !model || !bitmap) {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      self.postMessage({ type: 'RESULT', reqId, people: [], srcW, srcH, canvasW, canvasH, mirrored, inferMs: 0 });
      return;
    }

    const t0 = performance.now();
    try {
      let input = bitmap;
      // Draw onto OffscreenCanvas if needed so TF.js fromPixels is 100% consistent across browsers
      if (scratchCanvas && scratchCtx) {
        if (scratchCanvas.width !== srcW || scratchCanvas.height !== srcH) {
          scratchCanvas.width = srcW;
          scratchCanvas.height = srcH;
        }
        scratchCtx.drawImage(bitmap, 0, 0, srcW, srcH);
        input = scratchCanvas;
      }

      const preds = await model.detect(input, 8, 0.27);
      const people = [];
      for (let i = 0; i < preds.length; i++) {
        const p = preds[i];
        if (p.class === 'person' && p.score >= 0.27) {
          people.push({ bbox: p.bbox, score: p.score });
        }
      }

      self.postMessage({
        type: 'RESULT',
        reqId,
        people,
        srcW,
        srcH,
        canvasW,
        canvasH,
        mirrored,
        inferMs: performance.now() - t0,
      });
    } catch {
      self.postMessage({
        type: 'RESULT',
        reqId,
        people: [],
        srcW,
        srcH,
        canvasW,
        canvasH,
        mirrored,
        inferMs: performance.now() - t0,
      });
    } finally {
      if (bitmap && typeof bitmap.close === 'function') {
        bitmap.close();
      }
    }
  }
};
