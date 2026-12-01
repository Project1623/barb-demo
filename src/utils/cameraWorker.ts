import type { Tier } from './quality';
import { decodeMp4WithWebCodecs } from './webCodecsDecode';

type WorkerMsg =
  | { type: 'start'; buffer?: ArrayBuffer; videoUrl?: string; tier: Tier }
  | { type: 'allow-pass2' }
  | { type: 'hidden'; hidden: boolean }
  | { type: 'destroy' };

let destroyed = false;
let hidden = false;
let pass2Allowed = false;
const hiddenWaiters: Array<() => void> = [];
const pass2Waiters: Array<() => void> = [];
const flush = (list: Array<() => void>) => list.splice(0).forEach((fn) => fn());

async function run(input: { buffer?: ArrayBuffer; videoUrl?: string }, tier: Tier) {
  try {
    let buffer = input.buffer;
    if (!buffer && input.videoUrl) {
      const res = await fetch(input.videoUrl, { mode: 'cors' });
      if (res.ok && !destroyed) buffer = await res.arrayBuffer();
    }
    if (!buffer || destroyed) {
      if (!destroyed) self.postMessage({ type: 'fallback' });
      return;
    }

    const ok = await decodeMp4WithWebCodecs(buffer, tier, {
      isDestroyed: () => destroyed,
      waitIfPaused: () =>
        destroyed || !hidden ? Promise.resolve() : new Promise((r) => hiddenWaiters.push(r)),
      waitForPass2: () =>
        destroyed || pass2Allowed ? Promise.resolve() : new Promise((r) => pass2Waiters.push(r)),
      onMeta: (expectedFrameCount, pass1TargetCount) =>
        self.postMessage({ type: 'meta', expectedFrameCount, pass1TargetCount }),
      onFrame: async (pass, timestampUs, blob) => {
        const ab = await blob.arrayBuffer();
        if (destroyed) return;
        // @ts-expect-error DedicatedWorkerGlobalScope transfer list
        self.postMessage({ type: 'frame', pass, timestampUs, buffer: ab }, [ab]);
      },
      onPass1Done: () => self.postMessage({ type: 'pass1-done' }),
    });

    if (!destroyed) self.postMessage({ type: ok ? 'done' : 'fallback' });
  } catch {
    if (!destroyed) self.postMessage({ type: 'fallback' });
  }
}

self.onmessage = ({ data }: MessageEvent<WorkerMsg>) => {
  if (data.type === 'start') void run(data, data.tier);
  else if (data.type === 'allow-pass2') {
    pass2Allowed = true;
    flush(pass2Waiters);
  } else if (data.type === 'hidden') {
    hidden = data.hidden;
    if (!hidden) flush(hiddenWaiters);
  } else if (data.type === 'destroy') {
    destroyed = true;
    flush(hiddenWaiters);
    flush(pass2Waiters);
    self.close();
  }
};
