import { renderCogTileToRgba } from "../lib/map/cogRender";

interface TileRequest {
  requestId: number;
  layerId: string;
  fileName: string;
  layerType: "raster-ndvi" | "raster-rgb";
  z: number;
  x: number;
  y: number;
}

self.onmessage = async (event: MessageEvent<TileRequest>) => {
  const { requestId, fileName, layerType, z, x, y } = event.data;

  try {
    const size = 256;
    const rgba = await renderCogTileToRgba(layerType, fileName, z, x, y, size);
    if (!rgba) {
      self.postMessage({ requestId, buffer: null });
      return;
    }

    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      self.postMessage({ requestId, buffer: null });
      return;
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const buffer = await blob.arrayBuffer();
    self.postMessage({ requestId, buffer }, { transfer: [buffer] });
  } catch {
    self.postMessage({ requestId, buffer: null });
  }
};
