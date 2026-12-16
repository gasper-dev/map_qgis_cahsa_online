"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { CloudOff, Database, Layers, Wifi } from "lucide-react";
import type { ParcelLabelField } from "@/components/GisMap";

const GisMap = dynamic(
  () => import("@/components/GisMap").then((m) => m.GisMap),
  { ssr: false }
);
import { LayerManagerModal } from "@/components/LayerManagerModal";
import { getAllLocalLayers } from "@/lib/storage/db";
import {
  downloadLayer,
  removeLayer,
  type DownloadProgress,
} from "@/lib/storage/downloader";
import { getStorageEstimate } from "@/lib/storage/opfs";
import type {
  Catalog,
  CatalogLayer,
  LocalLayerRecord,
  StorageQuotaInfo,
} from "@/lib/storage/types";

const DEFAULT_CENTER: [number, number] = [-88.05565, 15.36298];

export default function HomePage() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [localLayers, setLocalLayers] = useState<Record<string, LocalLayerRecord>>({});
  const [activeLayerIds, setActiveLayerIds] = useState<string[]>([]);
  const [labelField, setLabelField] = useState<ParcelLabelField>("LOTE");
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  const [quota, setQuota] = useState<StorageQuotaInfo>({
    usageBytes: 0,
    quotaBytes: 0,
    persisted: false,
  });
  const [isOnline, setIsOnline] = useState(true);
  const [managerOpen, setManagerOpen] = useState(false);
  const abortControllers = useRef<Record<string, AbortController>>({});

  const refreshLocalState = useCallback(async () => {
    const [records, estimate] = await Promise.all([
      getAllLocalLayers(),
      getStorageEstimate(),
    ]);
    const map: Record<string, LocalLayerRecord> = {};
    for (const r of records) {
      map[r.id] = r;
    }
    setLocalLayers(map);
    setQuota(estimate);
    setActiveLayerIds((prev) => {
      if (prev.length > 0) return prev.filter((id) => Boolean(map[id]));
      return records.map((r) => r.id);
    });
    if (records.length === 0) {
      setManagerOpen(true);
    }
  }, []);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    fetch("/catalog.json")
      .then((r) => r.json())
      .then((data: Catalog) => setCatalog(data))
      .catch(() => {});

    refreshLocalState();

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [refreshLocalState]);

  const handleDownload = async (layer: CatalogLayer) => {
    const controller = new AbortController();
    abortControllers.current[layer.id] = controller;

    setDownloads((prev) => ({
      ...prev,
      [layer.id]: {
        layerId: layer.id,
        receivedBytes: 0,
        totalBytes: layer.sizeBytes,
        percent: 0,
      },
    }));

    try {
      await downloadLayer(
        layer,
        (progress) => {
          setDownloads((prev) => ({ ...prev, [layer.id]: progress }));
        },
        controller.signal
      );
      await refreshLocalState();
      setActiveLayerIds((prev) =>
        prev.includes(layer.id) ? prev : [...prev, layer.id]
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        console.error(err);
      }
    } finally {
      delete abortControllers.current[layer.id];
      setDownloads((prev) => {
        const next = { ...prev };
        delete next[layer.id];
        return next;
      });
    }
  };

  const handleCancel = (layerId: string) => {
    abortControllers.current[layerId]?.abort();
  };

  const handleDelete = async (record: LocalLayerRecord) => {
    await removeLayer(record);
    await refreshLocalState();
  };

  const toggleLayer = (id: string) => {
    setActiveLayerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const downloadedList = Object.values(localLayers);

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-slate-950">
      <GisMap
        center={catalog?.center ?? DEFAULT_CENTER}
        localLayers={localLayers}
        activeLayerIds={activeLayerIds}
        labelField={labelField}
      />

      {/* Top-left floating bar */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-2">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 shadow-lg backdrop-blur">
          <div>
            <h1 className="text-sm font-semibold text-white">CAHSA GIS</h1>
            <p className="flex items-center gap-1 text-[11px] text-slate-400">
              {isOnline ? (
                <>
                  <Wifi className="h-3 w-3 text-emerald-400" /> En línea
                </>
              ) : (
                <>
                  <CloudOff className="h-3 w-3 text-amber-400" /> Modo offline
                </>
              )}
            </p>
          </div>
          <button
            onClick={() => setManagerOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            <Database className="h-3.5 w-3.5" />
            Datos ({downloadedList.length})
          </button>
        </div>

        {downloadedList.length > 0 && (
          <div className="pointer-events-auto w-56 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 shadow-lg backdrop-blur">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
              <Layers className="h-3.5 w-3.5" /> Capas locales
            </div>
            <div className="space-y-1">
              {downloadedList.map((layer) => (
                <label
                  key={layer.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs text-slate-200 hover:bg-slate-800/70"
                >
                  <input
                    type="checkbox"
                    checked={activeLayerIds.includes(layer.id)}
                    onChange={() => toggleLayer(layer.id)}
                    className="accent-emerald-500"
                  />
                  <span className="truncate">{layer.name}</span>
                </label>
              ))}
            </div>
            {localLayers["parcelas-cahsa"] &&
              activeLayerIds.includes("parcelas-cahsa") && (
                <div className="mt-2 border-t border-slate-800 pt-2">
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Etiquetas de parcelas
                  </label>
                  <select
                    value={labelField}
                    onChange={(e) =>
                      setLabelField(e.target.value as ParcelLabelField)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="LOTE">Por Lote</option>
                    <option value="BLOQUE">Por Bloque</option>
                    <option value="DISTRITO">Por Distrito</option>
                    <option value="FINCA">Por Finca</option>
                    <option value="none">Sin etiquetas</option>
                  </select>
                </div>
              )}
          </div>
        )}
      </div>

      <LayerManagerModal
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        catalog={catalog}
        localLayers={localLayers}
        downloads={downloads}
        quota={quota}
        isOnline={isOnline}
        onDownload={handleDownload}
        onCancel={handleCancel}
        onDelete={handleDelete}
      />
    </main>
  );
}
