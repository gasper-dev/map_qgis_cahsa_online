import * as maplibregl from "maplibre-gl";

let registered = false;

interface PendingRequest {
  resolve: (buffer: ArrayBuffer) => void;
  reject: (err: unknown) => void;
}

const POOL_SIZE = 3;
let workers: Worker[] = [];
let nextWorkerIdx = 0;
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();

function getWorker(): Worker {
  if (workers.length === 0) {
    for (let i = 0; i < POOL_SIZE; i++) {
      const w = new Worker(
        new URL("../../workers/cog.worker.ts", import.meta.url),
        { type: "module" }
      );
      w.onmessage = (event: MessageEvent<{ requestId: number; buffer: ArrayBuffer | null }>) => {
        const { requestId, buffer } = event.data;
        const req = pending.get(requestId);
        if (req) {
          pending.delete(requestId);
          req.resolve(buffer ?? new ArrayBuffer(0));
        }
      };
      w.onerror = () => {
        // Reject nothing globally; individual requests time out or resolve empty
      };
      workers.push(w);
    }
  }
  const w = workers[nextWorkerIdx];
  nextWorkerIdx = (nextWorkerIdx + 1) % workers.length;
  return w;
}

function renderCogTileInWorker(
  layerType: string,
  fileName: string,
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  if (signal?.aborted) {
    return Promise.resolve(new ArrayBuffer(0));
  }

  const requestId = nextRequestId++;
  const worker = getWorker();

  return new Promise<ArrayBuffer>((resolve, reject) => {
    const onAbort = () => {
      if (pending.delete(requestId)) {
        resolve(new ArrayBuffer(0));
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    pending.set(requestId, {
      resolve: (buf) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(buf);
      },
      reject: (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    });

    worker.postMessage({
      requestId,
      layerType,
      fileName,
      z,
      x,
      y,
    });
  });
}

export function registerCogProtocol(): void {
  if (registered) return;
  registered = true;

  maplibregl.addProtocol("local-cog", async (params, abortController) => {
    const withoutScheme = params.url.replace("local-cog://", "");
    const parts = withoutScheme.split("/");
    const [layerType, fileName, zStr, xStr, yStr] = parts;
    const z = Number(zStr);
    const x = Number(xStr);
    const y = Number(yStr);

    if (!fileName || Number.isNaN(z) || Number.isNaN(x) || Number.isNaN(y)) {
      return { data: new ArrayBuffer(0) };
    }

    const data = await renderCogTileInWorker(
      layerType,
      fileName,
      z,
      x,
      y,
      abortController?.signal
    );
    return { data };
  });
}
