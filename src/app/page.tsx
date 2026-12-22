"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ChevronDown,
  ChevronUp,
  Database,
  EyeOff,
  Layers,
} from "lucide-react";
import type {
  ColorLegendItem,
  ParcelColorMode,
  ParcelLabelField,
} from "@/components/GisMap";

const GisMap = dynamic(
  () => import("@/components/GisMap").then((m) => m.GisMap),
  { ssr: false }
);
import { LayerManagerModal } from "@/components/LayerManagerModal";
import {
  deleteExcelDbData,
  getAllLocalLayers,
  getExcelDbData,
  saveExcelDbRows,
} from "@/lib/storage/db";
import {
  downloadLayer,
  importLayerFile,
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
  const [layersCollapsed, setLayersCollapsed] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [excelInfo, setExcelInfo] = useState<{
    fileName: string;
    count: number;
  } | null>(null);
  const [excelVersion, setExcelVersion] = useState(0);
  const [labelField, setLabelField] = useState<ParcelLabelField>("LOTE");
  const [colorMode, setColorMode] = useState<ParcelColorMode>("none");
  const [colorLegend, setColorLegend] = useState<ColorLegendItem[]>([]);
  const [downloads, setDownloads] = useState<Record<string, DownloadProgress>>({});
  const [quota, setQuota] = useState<StorageQuotaInfo>({
    usageBytes: 0,
    quotaBytes: 0,
    persisted: false,
  });
  const [managerOpen, setManagerOpen] = useState(false);
  const abortControllers = useRef<Record<string, AbortController>>({});

  const refreshLocalState = useCallback(async () => {
    const [records, estimate, excelData] = await Promise.all([
      getAllLocalLayers(),
      getStorageEstimate(),
      getExcelDbData(),
    ]);
    if (excelData) {
      setExcelInfo({
        fileName: excelData.fileName,
        count: excelData.rows.length,
      });
    }
    const map: Record<string, LocalLayerRecord> = {};
    for (const r of records) {
      map[r.id] = r;
    }
    setLocalLayers(map);
    setQuota(estimate);
    setActiveLayerIds((prev) => prev.filter((id) => Boolean(map[id])));
    if (records.length === 0) {
      setManagerOpen(true);
    }
    return map;
  }, []);

  const handleDownload = useCallback(
    async (layer: CatalogLayer, catalogVersion?: string) => {
      const controller = new AbortController();
      abortControllers.current[layer.id] = controller;

      setDownloads((prev) => ({
        ...prev,
        [layer.id]: {
          layerId: layer.id,
          receivedBytes: 0,
          totalBytes: layer.sizeBytes ?? 0,
          percent: 0,
        },
      }));

      try {
        await downloadLayer(
          layer,
          (progress) => {
            setDownloads((prev) => ({ ...prev, [layer.id]: progress }));
          },
          controller.signal,
          catalogVersion ?? catalog?.version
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
    },
    [catalog?.version, refreshLocalState]
  );

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      const [localMap, catalogData] = await Promise.all([
        refreshLocalState(),
        fetch("/catalog.json", { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<Catalog>) : null))
          .catch(() => null),
      ]);

      if (cancelled || !catalogData) return;
      setCatalog(catalogData);

      const autoLayers = catalogData.layers.filter(
        (layer) => layer.type === "vector-geojson"
      );

      for (const layer of autoLayers) {
        if (cancelled) break;
        const targetVersion = layer.version ?? catalogData.version;
        const existing = localMap[layer.id];
        if (!existing || existing.version !== targetVersion) {
          await handleDownload(layer, catalogData.version);
        }
      }
    };

    void init();

    return () => {
      cancelled = true;
    };
  }, [refreshLocalState, handleDownload]);

  const handleImport = async (layer: CatalogLayer, file: File) => {
    const controller = new AbortController();
    abortControllers.current[layer.id] = controller;

    setDownloads((prev) => ({
      ...prev,
      [layer.id]: {
        layerId: layer.id,
        receivedBytes: 0,
        totalBytes: file.size,
        percent: 0,
      },
    }));

    try {
      await importLayerFile(
        layer,
        file,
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

  const handleImportExcel = async (file: File) => {
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const dbSheetName =
        workbook.SheetNames.find((n) => n.trim().toLowerCase() === "db") ??
        workbook.SheetNames[0];
      const sheet = dbSheetName ? workbook.Sheets[dbSheetName] : undefined;
      if (!sheet) return;
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: "",
      });
      await saveExcelDbRows(rows, file.name);
      setExcelInfo({ fileName: file.name, count: rows.length });
      setExcelVersion((v) => v + 1);
    } catch (err) {
      console.error("Error al importar Excel:", err);
    }
  };

  const handleDeleteExcel = async () => {
    await deleteExcelDbData();
    setExcelInfo(null);
    setExcelVersion((v) => v + 1);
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
        colorMode={colorMode}
        onColorLegendChange={setColorLegend}
        excelVersion={excelVersion}
      />

      {/* Top-left floating bar */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-col gap-2">
        {hudHidden ? (
          <button
            type="button"
            onClick={() => setHudHidden(false)}
            title="Mostrar panel"
            className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs font-medium text-slate-200 shadow-lg backdrop-blur hover:bg-slate-800"
          >
            <Layers className="h-4 w-4 text-emerald-400" />
            <span>CAHSA GIS</span>
          </button>
        ) : (
          <>
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/90 px-3.5 py-2 shadow-lg backdrop-blur">
              <div>
                <h1 className="text-sm font-semibold text-white">CAHSA GIS</h1>
              </div>
              <button
                onClick={() => setManagerOpen(true)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                <Database className="h-3.5 w-3.5" />
                Datos ({downloadedList.length})
              </button>
              <button
                type="button"
                onClick={() => setHudHidden(true)}
                title="Ocultar panel"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <EyeOff className="h-4 w-4" />
              </button>
            </div>

        {downloadedList.length > 0 && (
          <div className="pointer-events-auto w-56 rounded-xl border border-slate-800 bg-slate-900/90 p-2.5 shadow-lg backdrop-blur">
            <button
              type="button"
              onClick={() => setLayersCollapsed((prev) => !prev)}
              className="flex w-full items-center justify-between text-[11px] font-medium text-slate-400 hover:text-slate-200"
            >
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" /> Capas disponibles
              </span>
              {layersCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
            {!layersCollapsed && (
              <>
                <div className="mt-1.5 space-y-1">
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
            {localLayers["parcelas-cahsa"] &&
              activeLayerIds.includes("parcelas-cahsa") && (
                <div className="mt-2 border-t border-slate-800 pt-2">
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Pintar mapa (Estimado)
                  </label>
                  <select
                    value={colorMode}
                    onChange={(e) =>
                      setColorMode(e.target.value as ParcelColorMode)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="none">Sin relleno</option>
                    <option value="frente_corte">Frente Corte</option>
                    <option value="tipo_corte">TIPO CORTE</option>
                  </select>
                  {colorMode !== "none" && (
                    <div className="mt-1.5 max-h-32 space-y-1 overflow-y-auto pr-1">
                      {colorLegend.length > 0 ? (
                        colorLegend.map((item) => (
                          <div
                            key={item.label}
                            className="flex items-center gap-1.5 text-[11px] text-slate-200"
                          >
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-sm"
                              style={{ backgroundColor: item.color }}
                            />
                            <span className="truncate">{item.label}</span>
                          </div>
                        ))
                      ) : (
                        <div className="text-[11px] text-slate-500">
                          {excelInfo
                            ? "Sin coincidencias en parcelas"
                            : "Importa el estimado en Datos"}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              </>
            )}
          </div>
        )}
          </>
        )}
      </div>

      <LayerManagerModal
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        catalog={catalog}
        localLayers={localLayers}
        downloads={downloads}
        quota={quota}
        onDownload={handleDownload}
        onImport={handleImport}
        onImportExcel={handleImportExcel}
        excelInfo={excelInfo}
        onCancel={handleCancel}
        onDelete={handleDelete}
        onDeleteExcel={handleDeleteExcel}
      />
    </main>
  );
}
