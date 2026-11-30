// Generates the procedural ground-detail texture off the main thread.
import { generateDetailData } from './GroundSurface.js';

self.onmessage = (e) => {
  const data = generateDetailData(e.data.size, e.data.seed);
  self.postMessage({ buffer: data.buffer }, [data.buffer]);
};
