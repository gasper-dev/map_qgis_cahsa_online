import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { GeoJsonFeatureCollection, LocalLayerRecord } from "./types";

interface CahsaGisDB extends DBSchema {
  layers: {
    key: string;
    value: LocalLayerRecord;
  };
  vectors: {
    key: string;
    value: {
      id: string;
      geojson: GeoJsonFeatureCollection;
    };
  };
  excel_db: {
    key: string;
    value: {
      id: string;
      rows: Record<string, unknown>[];
      updatedAt: string;
      fileName: string;
    };
  };
}

const DB_NAME = "cahsa-gis-db";
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<CahsaGisDB>> | null = null;

function getDb(): Promise<IDBPDatabase<CahsaGisDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CahsaGisDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("layers")) {
          db.createObjectStore("layers", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("vectors")) {
          db.createObjectStore("vectors", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("excel_db")) {
          db.createObjectStore("excel_db", { keyPath: "id" });
        }
      },
    });
  }
  return dbPromise;
}

export async function getAllLocalLayers(): Promise<LocalLayerRecord[]> {
  const db = await getDb();
  return db.getAll("layers");
}

export async function getLocalLayer(id: string): Promise<LocalLayerRecord | undefined> {
  const db = await getDb();
  return db.get("layers", id);
}

export async function saveLocalLayer(record: LocalLayerRecord): Promise<void> {
  const db = await getDb();
  await db.put("layers", record);
}

export async function deleteLocalLayer(id: string): Promise<void> {
  const db = await getDb();
  await db.delete("layers", id);
  await db.delete("vectors", id);
}

export async function saveVectorGeoJson(
  id: string,
  geojson: GeoJsonFeatureCollection
): Promise<void> {
  const db = await getDb();
  await db.put("vectors", { id, geojson });
}

export async function getVectorGeoJson(
  id: string
): Promise<GeoJsonFeatureCollection | undefined> {
  const db = await getDb();
  const row = await db.get("vectors", id);
  return row?.geojson;
}

export async function saveExcelDbRows(
  rows: Record<string, unknown>[],
  fileName: string
): Promise<void> {
  const db = await getDb();
  await db.put("excel_db", {
    id: "db",
    rows,
    updatedAt: new Date().toISOString(),
    fileName,
  });
}

export async function getExcelDbData(): Promise<{
  rows: Record<string, unknown>[];
  updatedAt: string;
  fileName: string;
} | null> {
  const db = await getDb();
  const row = await db.get("excel_db", "db");
  return row ?? null;
}

export async function deleteExcelDbData(): Promise<void> {
  const db = await getDb();
  await db.delete("excel_db", "db");
}
