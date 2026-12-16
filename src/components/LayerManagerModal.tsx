"use client";

import {
  CheckCircle2,
  CloudOff,
  ExternalLink,
  HardDrive,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { DownloadProgress } from "@/lib/storage/downloader";
import type {
  Catalog,
  CatalogLayer,
  LocalLayerRecord,
  StorageQuotaInfo,
} from "@/lib/storage/types";

interface LayerManagerModalProps {
  open: boolean;
  onClose: () => void;
  catalog: Catalog | null;
  localLayers: Record<string, LocalLayerRecord>;
  downloads: Record<string, DownloadProgress>;
  quota: StorageQuotaInfo;
  isOnline: boolean;
  onDownload: (layer: CatalogLayer) => void;
  onImport: (layer: CatalogLayer, file: File) => void;
  onImportExcel: (file: File) => void;
  excelInfo: { fileName: string; count: number } | null;
  onCancel: (layerId: string) => void;
  onDelete: (record: LocalLayerRecord) => void;
}

function toDirectOneDriveUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.endsWith(".sharepoint.com") ||
      parsed.hostname === "onedrive.live.com"
    ) {
      if (
        !parsed.pathname.endsWith("/download.aspx") &&
        !parsed.searchParams.has("download")
      ) {
        parsed.searchParams.set("download", "1");
      }
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return url;
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function LayerManagerModal({
  open,
  onClose,
  catalog,
  localLayers,
  downloads,
  quota,
  isOnline,
  onDownload,
  onImport,
  onImportExcel,
  excelInfo,
  onCancel,
  onDelete,
}: LayerManagerModalProps) {
  if (!open) return null;

  const layers = catalog?.layers ?? [];
  const updatesAvailable = layers.filter(
    (l) => localLayers[l.id] && localLayers[l.id].version !== l.version
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold">CAHSA GIS · Datos Offline</h2>
            <p className="text-xs text-slate-400">
              Descarga solo las capas que necesitas para trabajar sin conexión.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/50 px-5 py-2.5 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-emerald-400" />
            <span>
              Uso local: <strong>{formatMb(quota.usageBytes)}</strong>
              {quota.quotaBytes > 0 && ` / ${formatMb(quota.quotaBytes)}`}
            </span>
            {quota.persisted && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                Persistente
              </span>
            )}
          </div>
          {!isOnline && (
            <span className="flex items-center gap-1 text-amber-400">
              <CloudOff className="h-3.5 w-3.5" /> Sin conexión
            </span>
          )}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {updatesAvailable.length > 0 && isOnline && (
            <button
              onClick={() => updatesAvailable.forEach(onDownload)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500/20 px-4 py-2.5 text-sm font-medium text-amber-300 hover:bg-amber-500/30"
            >
              <RefreshCw className="h-4 w-4" />
              Actualizar {updatesAvailable.length} capa(s) modificada(s)
            </button>
          )}

          {layers.map((layer) => {
            const isExcel = layer.type === "exel" || layer.type === "excel";
            const local = localLayers[layer.id];
            const isLoaded = Boolean(local) || (isExcel && Boolean(excelInfo));
            const progress = downloads[layer.id];
            const hasUpdate = local && local.version !== layer.version;

            return (
              <div
                key={layer.id}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-medium text-white">{layer.name}</h3>
                      {local && !hasUpdate && (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      )}
                      {hasUpdate && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          Nueva versión
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {isExcel
                        ? `Excel (pestaña db)${excelInfo ? ` · ${excelInfo.count} registros` : ""}`
                        : layer.type === "vector-geojson"
                          ? "Vectorial"
                          : "Raster COG"}
                      {layer.sizeBytes ? ` · ${formatMb(layer.sizeBytes)}` : ""}
                      {layer.version ? ` · v${layer.version}` : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {progress ? (
                      <button
                        onClick={() => onCancel(layer.id)}
                        className="rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/30"
                      >
                        Cancelar ({progress.percent}%)
                      </button>
                    ) : isLoaded ? (
                      <>
                        {local && (
                          <button
                            onClick={() => onDelete(local)}
                            className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:bg-rose-500/20 hover:text-rose-300"
                            title="Eliminar capa local"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        {layer.url && (
                          <a
                            href={toDirectOneDriveUrl(layer.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Descargar desde OneDrive"
                            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            OneDrive
                          </a>
                        )}
                        <label
                          title="Importar archivo descargado"
                          className="flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Importar
                          <input
                            type="file"
                            accept={
                              isExcel
                                ? ".xlsx,.xls"
                                : layer.type === "vector-geojson"
                                  ? ".geojson,.json"
                                  : ".tif,.tiff"
                            }
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                if (isExcel) {
                                  onImportExcel(file);
                                } else {
                                  onImport(layer, file);
                                }
                              }
                              e.target.value = "";
                            }}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {progress && (
                  <div className="mt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-150"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {formatMb(progress.receivedBytes)} /{" "}
                      {formatMb(progress.totalBytes)}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
