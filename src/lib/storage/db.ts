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
}

const DB_NAME = "cahsa-gis-db";
const DB_VERSION = 1;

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
