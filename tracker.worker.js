/* Dedicated classic worker: the pinned MediaPipe WASM loader uses importScripts. */
let tracker = null;
const ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
self.onmessage = async ({ data: m }) => {
  if (m.type === 'init') {
    try {
      const { HandLandmarker, FilesetResolver } = await import(ROOT + '/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(ROOT + '/wasm');
      const config = {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
          delegate: m.delegate === 'CPU' ? 'CPU' : 'GPU',
        },
        runningMode: 'VIDEO',
        numHands: m.hands === 2 ? 2 : 1,
        minHandDetectionConfidence: 0.50,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.50,
      };
      try {
        tracker = await HandLandmarker.createFromOptions(files, config);
      } catch (e) {
        if (config.baseOptions.delegate === 'CPU') throw e;
        config.baseOptions.delegate = 'CPU';
        tracker = await HandLandmarker.createFromOptions(files, config);
      }
      self.postMessage({ type: 'ready', delegate: config.baseOptions.delegate });
    } catch (e) {
      self.postMessage({ type: 'init-error', message: String(e) });
    }
  } else if (m.type === 'frame') {
    const frame = m.frame;
    try {
      if (!tracker) throw Error('Tracker not initialized');
      const start = performance.now();
      const result = tracker.detectForVideo(frame, m.timestamp);
      self.postMessage({
        type: 'result',
        result: {
          landmarks: result.landmarks,
          worldLandmarks: result.worldLandmarks,
          handedness: result.handedness || result.handednesses,
        },
        timestamp: m.timestamp,
        ms: performance.now() - start,
      });
    } catch (e) {
      self.postMessage({ type: 'frame-error', message: String(e) });
    } finally {
      frame.close();
    }
  }
};
