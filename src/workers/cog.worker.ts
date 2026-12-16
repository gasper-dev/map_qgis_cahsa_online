import { fromBlob, type GeoTIFF } from "geotiff";
import { getOpfsFile } from "../lib/storage/opfs";

interface TileRequest {
  requestId: number;
  layerId: string;
  fileName: string;
  layerType: "raster-ndvi" | "raster-rgb";
  z: number;
  x: number;
  y: number;
}

const EARTH_CIRCUMFERENCE = 40075016.68557849;
const HALF_WORLD = EARTH_CIRCUMFERENCE / 2;

const tiffCache = new Map<string, Promise<GeoTIFF | null>>();

function getTiff(fileName: string): Promise<GeoTIFF | null> {
  let cached = tiffCache.get(fileName);
  if (!cached) {
    cached = getOpfsFile(fileName).then((file) => (file ? fromBlob(file) : null));
    tiffCache.set(fileName, cached);
  }
  return cached;
}

function tileToMercatorBbox(z: number, x: number, y: number): [number, number, number, number] {
  const n = Math.pow(2, z);
  const tileSize = EARTH_CIRCUMFERENCE / n;
  const minX = -HALF_WORLD + x * tileSize;
  const maxX = minX + tileSize;
  const maxY = HALF_WORLD - y * tileSize;
  const minY = maxY - tileSize;
  return [minX, minY, maxX, maxY];
}

function ndviToRgba(val: number): [number, number, number, number] {
  if (!Number.isFinite(val) || val < -1 || val > 1) return [0, 0, 0, 0];
  // Normalize [-0.1, 0.85] -> [0, 1]
  const t = Math.max(0, Math.min(1, (val + 0.1) / 0.95));
  if (t < 0.35) {
    const k = t / 0.35;
    return [215, Math.round(48 + k * 140), 39, 220];
  }
  if (t < 0.65) {
    const k = (t - 0.35) / 0.3;
    return [Math.round(253 - k * 90), Math.round(220 + k * 20), Math.round(97 - k * 30), 220];
  }
  const k = (t - 0.65) / 0.35;
  return [Math.round(120 - k * 94), Math.round(205 - k * 55), Math.round(65 - k * 30), 230];
}

self.onmessage = async (event: MessageEvent<TileRequest>) => {
  const { requestId, fileName, layerType, z, x, y } = event.data;

  try {
    const tiff = await getTiff(fileName);
    if (!tiff) {
      self.postMessage({ requestId, buffer: null });
      return;
    }

    const image = await tiff.getImage();
    const [imgMinX, imgMinY, imgMaxX, imgMaxY] = image.getBoundingBox();
    const [minX, minY, maxX, maxY] = tileToMercatorBbox(z, x, y);

    if (maxX <= imgMinX || minX >= imgMaxX || maxY <= imgMinY || minY >= imgMaxY) {
      self.postMessage({ requestId, buffer: null });
      return;
    }

    const size = 256;
    const rasters = await tiff.readRasters({
      bbox: [minX, minY, maxX, maxY],
      width: size,
      height: size,
      interleave: true,
      resampleMethod: "bilinear",
    });

    const data = rasters as unknown as ArrayLike<number>;
    const rgba = new Uint8ClampedArray(size * size * 4);

    if (layerType === "raster-ndvi") {
      for (let i = 0; i < size * size; i++) {
        const [r, g, b, a] = ndviToRgba(data[i]);
        const idx = i * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = a;
      }
    } else {
      for (let i = 0; i < size * size; i++) {
        const s = i * 3;
        const r = data[s];
        const g = data[s + 1];
        const b = data[s + 2];
        const idx = i * 4;
        if (r === 0 && g === 0 && b === 0) {
          rgba[idx + 3] = 0;
        } else {
          rgba[idx] = Math.max(0, Math.min(255, r));
          rgba[idx + 1] = Math.max(0, Math.min(255, g));
          rgba[idx + 2] = Math.max(0, Math.min(255, b));
          rgba[idx + 3] = 255;
        }
      }
    }

    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      self.postMessage({ requestId, buffer: null });
      return;
    }
    ctx.putImageData(new ImageData(rgba, size, size), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const buffer = await blob.arrayBuffer();

    self.postMessage({ requestId, buffer }, { transfer: [buffer] });
  } catch {
    self.postMessage({ requestId, buffer: null });
  }
};
