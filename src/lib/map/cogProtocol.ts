import * as maplibregl from "maplibre-gl";
import { renderCogTileToRgba } from "./cogRender";

let registered = false;

async function renderCogTile(
  layerType: string,
  fileName: string,
  z: number,
  x: number,
  y: number
): Promise<ArrayBuffer> {
  const size = 256;
  const rgba = await renderCogTileToRgba(layerType, fileName, z, x, y, size);
  if (!rgba) return new ArrayBuffer(0);

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new ArrayBuffer(0);

  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  return blob ? blob.arrayBuffer() : new ArrayBuffer(0);
}

export function registerCogProtocol(): void {
  if (registered) return;
  registered = true;

  maplibregl.addProtocol("local-cog", async (params) => {
    const raw = params.url.replace("local-cog://", "");
    const parts = raw.split("/");
    if (parts.length < 5) {
      return { data: new ArrayBuffer(0) };
    }
    const [layerType, fileName, zStr, xStr, yStr] = parts;
    try {
      const data = await renderCogTile(
        layerType,
        fileName,
        Number(zStr),
        Number(xStr),
        Number(yStr)
      );
      return { data };
    } catch {
      return { data: new ArrayBuffer(0) };
    }
  });
}
