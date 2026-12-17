export type LayerType = "vector-geojson" | "raster-ndvi" | "raster-rgb" | "exel" | "excel";

export interface CatalogLayer {
  id: string;
  name: string;
  type: LayerType;
  file: string;
  nombre?: string;
  telefono?: string;
  url?: string;
  onedriveId?: string;
  sizeBytes?: number;
  version?: string;
  crs?: string;
  bands?: number;
  dataType?: string;
  featureCount?: number;
  properties?: string[];
}

export interface Catalog {
  version: string;
  generatedAt: string;
  center: [number, number];
  bbox: [number, number, number, number];
  layers: CatalogLayer[];
}

export interface LocalLayerRecord {
  id: string;
  name: string;
  type: LayerType;
  version: string;
  sizeBytes: number;
  downloadedAt: string;
  storageKind: "opfs" | "idb";
  fileName: string;
}

import type { GeoJSONSourceSpecification } from "maplibre-gl";

export type GeoJsonFeatureCollection = Extract<
  GeoJSONSourceSpecification["data"],
  { type: "FeatureCollection" }
>;

export interface StorageQuotaInfo {
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
}
