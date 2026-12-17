import { fromBlob, type GeoTIFF, type GeoTIFFImage } from "geotiff";
import { getOpfsFile } from "../storage/opfs";
import { getNdviStops, ndviToRgba } from "./ndviStyle";

const EARTH_RADIUS = 6378137;
const EARTH_CIRCUMFERENCE = 2 * Math.PI * EARTH_RADIUS;
const HALF_WORLD = EARTH_CIRCUMFERENCE / 2;

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
const UTM_K0 = 0.9996;

const tiffCache = new Map<string, Promise<GeoTIFF | null>>();

export function getTiff(fileName: string): Promise<GeoTIFF | null> {
  let cached = tiffCache.get(fileName);
  if (!cached) {
    cached = getOpfsFile(fileName).then((file) => (file ? fromBlob(file) : null));
    tiffCache.set(fileName, cached);
  }
  return cached;
}

export function tileToMercatorBbox(
  z: number,
  x: number,
  y: number
): [number, number, number, number] {
  const n = Math.pow(2, z);
  const tileSize = EARTH_CIRCUMFERENCE / n;
  const minX = -HALF_WORLD + x * tileSize;
  const maxX = minX + tileSize;
  const maxY = HALF_WORLD - y * tileSize;
  const minY = maxY - tileSize;
  return [minX, minY, maxX, maxY];
}

function mercatorToLonLat(mx: number, my: number): [number, number] {
  const lon = (mx / EARTH_RADIUS) * (180 / Math.PI);
  const lat =
    (2 * Math.atan(Math.exp(my / EARTH_RADIUS)) - Math.PI / 2) * (180 / Math.PI);
  return [lon, lat];
}

function lonLatToUtm(
  lonDeg: number,
  latDeg: number,
  zone: number,
  isSouth: boolean
): [number, number] {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = WGS84_EP2 * cosLat * cosLat;
  const A = cosLat * (lon - lon0);

  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * lat -
      ((3 * WGS84_E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * lat) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * lat) -
      ((35 * e6) / 3072) * Math.sin(6 * lat));

  const easting =
    UTM_K0 *
      N *
      (A +
        ((1 - T + C) * A * A * A) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * Math.pow(A, 5)) / 120) +
    500000.0;

  let northing =
    UTM_K0 *
    (M +
      N *
        tanLat *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * Math.pow(A, 6)) /
            720));

  if (isSouth) {
    northing += 10000000.0;
  }

  return [easting, northing];
}

function getEpsgCode(image: GeoTIFFImage): number {
  const geoKeys = image.getGeoKeys() as Record<string, number> | undefined;
  if (!geoKeys) return 3857;
  return geoKeys.ProjectedCSTypeGeoKey || geoKeys.GeographicTypeGeoKey || 3857;
}

function transformMercatorToCrs(
  mx: number,
  my: number,
  epsg: number
): [number, number] {
  if (epsg === 3857) return [mx, my];
  const [lon, lat] = mercatorToLonLat(mx, my);
  if (epsg === 4326) return [lon, lat];
  if (epsg >= 32601 && epsg <= 32660) {
    return lonLatToUtm(lon, lat, epsg - 32600, false);
  }
  if (epsg >= 32701 && epsg <= 32760) {
    return lonLatToUtm(lon, lat, epsg - 32700, true);
  }
  return [mx, my];
}

function mercatorBboxToCrsBbox(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  epsg: number
): [number, number, number, number] {
  if (epsg === 3857) return [minX, minY, maxX, maxY];
  const corners: [number, number][] = [
    transformMercatorToCrs(minX, minY, epsg),
    transformMercatorToCrs(maxX, minY, epsg),
    transformMercatorToCrs(minX, maxY, epsg),
    transformMercatorToCrs(maxX, maxY, epsg),
  ];
  let cMinX = Infinity;
  let cMinY = Infinity;
  let cMaxX = -Infinity;
  let cMaxY = -Infinity;
  for (const [cx, cy] of corners) {
    if (cx < cMinX) cMinX = cx;
    if (cy < cMinY) cMinY = cy;
    if (cx > cMaxX) cMaxX = cx;
    if (cy > cMaxY) cMaxY = cy;
  }
  return [cMinX, cMinY, cMaxX, cMaxY];
}

function isValidNdvi(val: number, noDataValue: number): boolean {
  return Number.isFinite(val) && val !== noDataValue && val >= -1 && val <= 1;
}

/**
 * QGIS-style 2x2 bilinear kernel on raw Float32 NDVI values (early resampling),
 * ignoring NoData neighbors so -9999 never bleeds into valid pixels.
 */
function sampleNdviBilinear2x2(
  data: ArrayLike<number>,
  width: number,
  height: number,
  fx: number,
  fy: number,
  noDataValue: number
): number {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const dx = fx - x0;
  const dy = fy - y0;

  const x1 = Math.min(width - 1, Math.max(0, x0 + 1));
  const y1 = Math.min(height - 1, Math.max(0, y0 + 1));
  const cx0 = Math.min(width - 1, Math.max(0, x0));
  const cy0 = Math.min(height - 1, Math.max(0, y0));

  const v00 = data[cy0 * width + cx0];
  const v10 = data[cy0 * width + x1];
  const v01 = data[y1 * width + cx0];
  const v11 = data[y1 * width + x1];

  const w00 = (1 - dx) * (1 - dy);
  const w10 = dx * (1 - dy);
  const w01 = (1 - dx) * dy;
  const w11 = dx * dy;

  let sum = 0;
  let wSum = 0;

  if (isValidNdvi(v00, noDataValue)) {
    sum += v00 * w00;
    wSum += w00;
  }
  if (isValidNdvi(v10, noDataValue)) {
    sum += v10 * w10;
    wSum += w10;
  }
  if (isValidNdvi(v01, noDataValue)) {
    sum += v01 * w01;
    wSum += w01;
  }
  if (isValidNdvi(v11, noDataValue)) {
    sum += v11 * w11;
    wSum += w11;
  }

  return wSum > 0 ? sum / wSum : noDataValue;
}

export async function renderCogTileToRgba(
  layerType: string,
  fileName: string,
  z: number,
  x: number,
  y: number,
  size = 256
): Promise<Uint8ClampedArray | null> {
  const tiff = await getTiff(fileName);
  if (!tiff) return null;

  const image = await tiff.getImage();
  const epsg = getEpsgCode(image);
  const [imgMinX, imgMinY, imgMaxX, imgMaxY] = image.getBoundingBox();
  const [mMinX, mMinY, mMaxX, mMaxY] = tileToMercatorBbox(z, x, y);
  const [cMinX, cMinY, cMaxX, cMaxY] = mercatorBboxToCrsBbox(
    mMinX,
    mMinY,
    mMaxX,
    mMaxY,
    epsg
  );

  if (
    cMaxX <= imgMinX ||
    cMinX >= imgMaxX ||
    cMaxY <= imgMinY ||
    cMinY >= imgMaxY
  ) {
    return null;
  }

  const rgba = new Uint8ClampedArray(size * size * 4);
  const noDataVal = image.getGDALNoData() ?? -9999;

  if (epsg === 3857) {
    const rasters = await tiff.readRasters({
      bbox: [mMinX, mMinY, mMaxX, mMaxY],
      width: size,
      height: size,
      interleave: true,
      resampleMethod: layerType === "raster-ndvi" ? "nearest" : "bilinear",
    });

    const data = rasters as unknown as ArrayLike<number>;
    if (layerType === "raster-ndvi") {
      const stops = await getNdviStops();
      for (let i = 0; i < size * size; i++) {
        const [r, g, b, a] = ndviToRgba(data[i], stops, noDataVal);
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
    return rgba;
  }

  // Reprojected path (e.g. EPSG:32616 UTM 16N -> EPSG:3857 Web Mercator)
  const rasters = await tiff.readRasters({
    bbox: [cMinX, cMinY, cMaxX, cMaxY],
    width: size,
    height: size,
    interleave: true,
    resampleMethod: "nearest",
  });

  const data = rasters as unknown as ArrayLike<number>;
  const cSpanX = cMaxX - cMinX;
  const cSpanY = cMaxY - cMinY;
  const mSpanX = mMaxX - mMinX;
  const mSpanY = mMaxY - mMinY;

  if (layerType === "raster-ndvi") {
    const stops = await getNdviStops();
    for (let py = 0; py < size; py++) {
      const my = mMaxY - ((py + 0.5) / size) * mSpanY;
      for (let px = 0; px < size; px++) {
        const mx = mMinX + ((px + 0.5) / size) * mSpanX;
        const [cx, cy] = transformMercatorToCrs(mx, my, epsg);
        const fx = ((cx - cMinX) / cSpanX) * size - 0.5;
        const fy = ((cMaxY - cy) / cSpanY) * size - 0.5;

        if (fx < -0.5 || fx >= size - 0.5 || fy < -0.5 || fy >= size - 0.5) continue;

        const val = sampleNdviBilinear2x2(data, size, size, fx, fy, noDataVal);
        const [r, g, b, a] = ndviToRgba(val, stops, noDataVal);
        const idx = (py * size + px) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = a;
      }
    }
  } else {
    for (let py = 0; py < size; py++) {
      const my = mMaxY - ((py + 0.5) / size) * mSpanY;
      for (let px = 0; px < size; px++) {
        const mx = mMinX + ((px + 0.5) / size) * mSpanX;
        const [cx, cy] = transformMercatorToCrs(mx, my, epsg);
        const col = Math.floor(((cx - cMinX) / cSpanX) * size);
        const row = Math.floor(((cMaxY - cy) / cSpanY) * size);

        if (col < 0 || col >= size || row < 0 || row >= size) continue;

        const s = (row * size + col) * 3;
        const r = data[s];
        const g = data[s + 1];
        const b = data[s + 2];
        const idx = (py * size + px) * 4;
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
  }

  return rgba;
}
