import {
  deleteLocalLayer,
  saveLocalLayer,
  saveVectorGeoJson,
} from "./db";
import {
  deleteOpfsFile,
  isOpfsSupported,
  requestPersistentStorage,
  writeStreamToOpfs,
} from "./opfs";
import type {
  CatalogLayer,
  GeoJsonFeatureCollection,
  LocalLayerRecord,
} from "./types";

export interface DownloadProgress {
  layerId: string;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

function isOneDriveOrSharePointUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "sharepoint.com" ||
      host.endsWith(".sharepoint.com") ||
      host === "onedrive.live.com" ||
      host.endsWith(".onedrive.live.com") ||
      host === "1drv.ms"
    );
  } catch {
    return false;
  }
}

export function resolveLayerUrl(layer: CatalogLayer): string {
  if (layer.onedriveId) {
    return `/api/onedrive?uniqueId=${encodeURIComponent(layer.onedriveId)}`;
  }
  if (layer.url) {
    if (isOneDriveOrSharePointUrl(layer.url)) {
      return `/api/onedrive?url=${encodeURIComponent(layer.url)}`;
    }
    return layer.url;
  }
  if (layer.type === "vector-geojson") {
    const encodedPath = layer.file
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    return `/${encodedPath}`;
  }
  return `/api/gis-data/${layer.file}`;
}

export async function downloadLayer(
  layer: CatalogLayer,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal,
  catalogVersion?: string
): Promise<LocalLayerRecord> {
  await requestPersistentStorage();

  const url = resolveLayerUrl(layer);
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Error HTTP ${res.status} al descargar ${layer.name}`);
  }

  const totalBytes =
    Number(res.headers.get("content-length")) || (layer.sizeBytes ?? 0);
  const fileName = `${layer.id}.cog.tif`;

  if (layer.type === "vector-geojson") {
    let text = "";
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let receivedBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
        text += decoder.decode(value, { stream: true });
        const percent =
          totalBytes > 0
            ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
            : 0;
        onProgress?.({
          layerId: layer.id,
          receivedBytes,
          totalBytes: Math.max(totalBytes, receivedBytes),
          percent,
        });
      }
      text += decoder.decode();
    } else {
      text = await res.text();
    }
    const geojson = JSON.parse(text) as GeoJsonFeatureCollection;
    await saveVectorGeoJson(layer.id, geojson);

    const record: LocalLayerRecord = {
      id: layer.id,
      name: layer.name,
      type: layer.type,
      version: layer.version ?? catalogVersion ?? "1.0",
      sizeBytes: text.length,
      downloadedAt: new Date().toISOString(),
      storageKind: "idb",
      fileName: `${layer.id}.geojson`,
    };
    await saveLocalLayer(record);
    onProgress?.({
      layerId: layer.id,
      receivedBytes: text.length,
      totalBytes: text.length,
      percent: 100,
    });
    return record;
  }

  if (!isOpfsSupported()) {
    throw new Error(
      "Tu navegador no soporta OPFS para almacenar rasters grandes offline."
    );
  }
  if (!res.body) {
    throw new Error("La respuesta no contiene stream de datos.");
  }

  const written = await writeStreamToOpfs(
    fileName,
    res.body,
    (receivedBytes) => {
      const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
      onProgress?.({
        layerId: layer.id,
        receivedBytes,
        totalBytes,
        percent,
      });
    },
    signal
  );

  const record: LocalLayerRecord = {
    id: layer.id,
    name: layer.name,
    type: layer.type,
    version: layer.version ?? "1.0",
    sizeBytes: written,
    downloadedAt: new Date().toISOString(),
    storageKind: "opfs",
    fileName,
  };
  await saveLocalLayer(record);
  return record;
}

export async function importLayerFile(
  layer: CatalogLayer,
  file: File,
  onProgress?: (progress: DownloadProgress) => void,
  signal?: AbortSignal
): Promise<LocalLayerRecord> {
  await requestPersistentStorage();

  const totalBytes = file.size;

  if (layer.type === "vector-geojson") {
    const text = await file.text();
    const geojson = JSON.parse(text) as GeoJsonFeatureCollection;
    await saveVectorGeoJson(layer.id, geojson);

    const record: LocalLayerRecord = {
      id: layer.id,
      name: layer.name,
      type: layer.type,
      version: layer.version ?? "1.0",
      sizeBytes: file.size,
      downloadedAt: new Date().toISOString(),
      storageKind: "idb",
      fileName: `${layer.id}.geojson`,
    };
    await saveLocalLayer(record);
    onProgress?.({
      layerId: layer.id,
      receivedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
    });
    return record;
  }

  if (!isOpfsSupported()) {
    throw new Error(
      "Tu navegador no soporta OPFS para almacenar rasters grandes offline."
    );
  }

  const fileName = `${layer.id}.cog.tif`;
  const written = await writeStreamToOpfs(
    fileName,
    file.stream(),
    (receivedBytes) => {
      const percent =
        totalBytes > 0
          ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
          : 0;
      onProgress?.({
        layerId: layer.id,
        receivedBytes,
        totalBytes,
        percent,
      });
    },
    signal
  );

  const record: LocalLayerRecord = {
    id: layer.id,
    name: layer.name,
    type: layer.type,
    version: layer.version ?? "1.0",
    sizeBytes: written,
    downloadedAt: new Date().toISOString(),
    storageKind: "opfs",
    fileName,
  };
  await saveLocalLayer(record);
  return record;
}

export async function removeLayer(record: LocalLayerRecord): Promise<void> {
  if (record.storageKind === "opfs") {
    await deleteOpfsFile(record.fileName);
  }
  await deleteLocalLayer(record.id);
}
