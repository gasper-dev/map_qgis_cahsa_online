"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { registerCogProtocol } from "@/lib/map/cogProtocol";
import { getExcelDbData, getVectorGeoJson } from "@/lib/storage/db";
import type { LocalLayerRecord } from "@/lib/storage/types";

export type ParcelLabelField = "LOTE" | "BLOQUE" | "DISTRITO" | "FINCA" | "none";
export type ParcelColorMode = "none" | "frente_corte" | "tipo_corte";

export interface ColorLegendItem {
  label: string;
  color: string;
}

interface GeoJsonFeature {
  type: "Feature";
  geometry: unknown;
  properties: Record<string, unknown> | null;
  [key: string]: unknown;
}

interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: GeoJsonFeature[];
  [key: string]: unknown;
}

const COLOR_PALETTE = [
  "#10b981", // emerald
  "#f59e0b", // amber
  "#3b82f6", // blue
  "#ef4444", // red
  "#a855f7", // purple
  "#06b6d4", // cyan
  "#f97316", // orange
  "#ec4899", // pink
  "#84cc16", // lime
  "#14b8a6", // teal
  "#eab308", // yellow
  "#6366f1", // indigo
];

interface GisMapProps {
  center: [number, number];
  localLayers: Record<string, LocalLayerRecord>;
  activeLayerIds: string[];
  labelField: ParcelLabelField;
  colorMode?: ParcelColorMode;
  onColorLegendChange?: (items: ColorLegendItem[]) => void;
  excelVersion?: number;
}

function normKey(val: unknown): string {
  return String(val ?? "")
    .trim()
    .toUpperCase();
}

function findExcelRow(
  p: Record<string, unknown>,
  idx: Map<string, Record<string, unknown>>,
  byLote: Map<string, Record<string, unknown>>
): Record<string, unknown> | undefined {
  const lote = normKey(p.LOTE);
  const bloque = normKey(p.BLOQUE);
  return (
    idx.get(`${normKey(p.FINCA)}|${lote}`) ??
    idx.get(`${normKey(p.FINCAID)}|${lote}`) ??
    byLote.get(lote) ??
    (bloque
      ? idx.get(`${normKey(p.FINCA)}|${bloque}`) ??
        idx.get(`${normKey(p.FINCAID)}|${bloque}`) ??
        byLote.get(bloque)
      : undefined)
  );
}

function getRowFieldValue(
  row: Record<string, unknown> | undefined,
  mode: ParcelColorMode
): string {
  if (!row || mode === "none") return "";
  const target = mode === "frente_corte" ? "FRENTE CORTE" : "TIPO CORTE";
  for (const [k, v] of Object.entries(row)) {
    if (normKey(k) === target) {
      return String(v ?? "").trim();
    }
  }
  return "";
}

interface GpsStatus {
  accuracy: number | null;
  error: string | null;
  isOffline: boolean;
  weakNetwork: boolean;
}

export function GisMap({
  center,
  localLayers,
  activeLayerIds,
  labelField,
  colorMode = "none",
  onColorLegendChange,
  excelVersion = 0,
}: GisMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const geolocateRef = useRef<maplibregl.GeolocateControl | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>({
    accuracy: null,
    error: null,
    isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
    weakNetwork: false,
  });
  const excelIndexRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const excelByLoteRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const rawGeoJsonRef = useRef<GeoJsonFeatureCollection | null>(null);

  useEffect(() => {
    let cancelled = false;
    getExcelDbData().then((data) => {
      if (cancelled || !data) return;
      const idx = new Map<string, Record<string, unknown>>();
      const byLote = new Map<string, Record<string, unknown>>();
      for (const row of data.rows) {
        const finca = normKey(row["Finca"] ?? row["FINCA"]);
        const lote = normKey(row["LoteID"] ?? row["LOTE"]);
        if (finca && lote) {
          idx.set(`${finca}|${lote}`, row);
        }
        if (lote && !byLote.has(lote)) {
          byLote.set(lote, row);
        }
      }
      excelIndexRef.current = idx;
      excelByLoteRef.current = byLote;
    });
    return () => {
      cancelled = true;
    };
  }, [excelVersion]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    maplibregl.setWorkerUrl("/api/maplibre-worker");
    registerCogProtocol();

    const map = new maplibregl.Map({
      container: containerRef.current,
      center,
      zoom: 11,
      style: {
        version: 8,
        glyphs: "https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf",
        sources: {
          osm: {
            type: "raster",
            tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "© OpenStreetMap",
          },
        },
        layers: [
          {
            id: "bg",
            type: "background",
            paint: { "background-color": "#0f172a" },
          },
          {
            id: "osm-base",
            type: "raster",
            source: "osm",
            paint: { "raster-opacity": 0.45 },
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      },
      trackUserLocation: true,
      showAccuracyCircle: true,
    });
    geolocateRef.current = geolocate;
    map.addControl(geolocate, "top-right");

    geolocate.on("geolocate", (e) => {
      setGpsStatus((prev) => ({
        ...prev,
        accuracy: Math.round(e.coords.accuracy),
        error: null,
      }));
    });

    geolocate.on("error", (e) => {
      let msg = "No se pudo obtener la ubicación";
      if (e.code === 1) msg = "Permiso de ubicación denegado";
      else if (e.code === 2) msg = "Señal GPS no disponible";
      else if (e.code === 3) msg = "Tiempo de espera agotado al buscar GPS";
      setGpsStatus((prev) => ({ ...prev, error: msg }));
    });

    const updateNetworkStatus = () => {
      const conn = (
        navigator as Navigator & {
          connection?: { effectiveType?: string; addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void };
        }
      ).connection;
      const eff = conn?.effectiveType;
      setGpsStatus((prev) => ({
        ...prev,
        isOffline: !navigator.onLine,
        weakNetwork: eff === "2g" || eff === "slow-2g",
      }));
    };

    updateNetworkStatus();
    window.addEventListener("online", updateNetworkStatus);
    window.addEventListener("offline", updateNetworkStatus);
    const navConn = (
      navigator as Navigator & {
        connection?: { addEventListener?: (t: string, cb: () => void) => void; removeEventListener?: (t: string, cb: () => void) => void };
      }
    ).connection;
    navConn?.addEventListener?.("change", updateNetworkStatus);

    map.on("load", () => {
      geolocate.trigger();
    });

    map.on("click", "parcelas-fill", (e) => {
      if (
        map.getLayer("puntos-muestreo-circle") &&
        map.queryRenderedFeatures(e.point, { layers: ["puntos-muestreo-circle"] }).length > 0
      ) {
        return;
      }
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      const p = feature.properties;
      const row = findExcelRow(p, excelIndexRef.current, excelByLoteRef.current);

const EXCEL_DATE_COLUMNS = new Set([
  "FECHA MAX",
  "INICIO SEM COSECHA",
  "FIN SEM COSECHA",
]);

function formatExcelCellValue(key: string, value: unknown): string {
  const normalizedKey = key.trim().toUpperCase().replace(/\s+/g, " ");
  if (!EXCEL_DATE_COLUMNS.has(normalizedKey)) {
    return String(value);
  }

  let date: Date | null = null;
  if (typeof value === "number" && Number.isFinite(value) && value > 20000 && value < 100000) {
    date = new Date(Math.round((value - 25569) * 86400 * 1000));
  } else if (value instanceof Date && !Number.isNaN(value.getTime())) {
    date = value;
  } else if (typeof value === "string") {
    const num = Number(value.trim());
    if (Number.isFinite(num) && num > 20000 && num < 100000) {
      date = new Date(Math.round((num - 25569) * 86400 * 1000));
    }
  }

  if (!date) return String(value);
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = date.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

      const excelRowsHtml = row
        ? Object.entries(row)
            .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
            .map(
              ([k, v]) =>
                `<tr><td style="padding:2px 6px 2px 0;color:#475569;font-weight:600;white-space:nowrap">${k}</td><td style="padding:2px 0;color:#0f172a">${formatExcelCellValue(k, v)}</td></tr>`
            )
            .join("")
        : "";

      new maplibregl.Popup({ maxWidth: "340px" })
        .setLngLat(e.lngLat)
        .setHTML(
          `<div style="color:#0f172a;font-size:12px;line-height:1.4;max-height:260px;overflow-y:auto">
            <div style="margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid #e2e8f0">
              <strong>Finca:</strong> ${p.FINCA ?? "-"}<br/>
              <strong>Lote:</strong> ${p.LOTE ?? "-"} · <strong>Bloque:</strong> ${p.BLOQUE ?? "-"}<br/>
              <strong>Distrito:</strong> ${p.DISTRITO ?? "-"}
            </div>
            ${
              excelRowsHtml
                ? `<table style="width:100%;border-collapse:collapse;font-size:11px">${excelRowsHtml}</table>`
                : `<div style="color:#64748b;font-size:11px">Sin datos de Excel (importa la pestaña db en Datos)</div>`
            }
          </div>`
        )
        .addTo(map);
    });

    map.on("mouseenter", "parcelas-fill", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "parcelas-fill", () => {
      map.getCanvas().style.cursor = "";
    });

    map.on("click", "puntos-muestreo-circle", (e) => {
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      const p = feature.properties;

      new maplibregl.Popup({ maxWidth: "320px" })
        .setLngLat(e.lngLat)
        .setHTML(
          `<div style="color:#0f172a;font-size:12px;line-height:1.5">
            <div style="font-weight:700;margin-bottom:4px;padding-bottom:4px;border-bottom:1px solid #e2e8f0">
              Punto de Muestreo ${p.fid !== undefined ? `#${p.fid}` : ""}
            </div>
            <div><strong>Indicaciones:</strong> ${p.indicaciones ?? "-"}</div>
          </div>`
        )
        .addTo(map);
    });

    map.on("mouseenter", "puntos-muestreo-circle", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "puntos-muestreo-circle", () => {
      map.getCanvas().style.cursor = "";
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [center]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const syncLayers = async () => {
      if (!map.isStyleLoaded()) {
        map.once("styledata", syncLayers);
        return;
      }

      // Sync raster COG layers
      for (const record of Object.values(localLayers)) {
        if (record.type === "vector-geojson") continue;
        const sourceId = `cog-${record.id}`;
        const layerId = `cog-layer-${record.id}`;
        const isActive = activeLayerIds.includes(record.id);

        if (isActive && !map.getSource(sourceId)) {
          map.addSource(sourceId, {
            type: "raster",
            tiles: [`local-cog://${record.type}/${record.fileName}/{z}/{x}/{y}`],
            tileSize: 256,
            maxzoom: 18,
          });
          map.addLayer(
            {
              id: layerId,
              type: "raster",
              source: sourceId,
              paint: {
                "raster-opacity": 0.9,
                "raster-resampling": "linear",
              },
            },
            map.getLayer("parcelas-fill") ? "parcelas-fill" : undefined
          );
        } else if (!isActive && map.getLayer(layerId)) {
          map.removeLayer(layerId);
          map.removeSource(sourceId);
        }
      }

      // Sync vector parcelas layer
      const vectorRecord = localLayers["parcelas-cahsa"];
      const vectorActive = vectorRecord && activeLayerIds.includes("parcelas-cahsa");

      if (vectorActive && !map.getSource("parcelas")) {
        const geojson = await getVectorGeoJson("parcelas-cahsa");
        if (geojson && !map.getSource("parcelas")) {
          rawGeoJsonRef.current = geojson as unknown as GeoJsonFeatureCollection;
          map.addSource("parcelas", { type: "geojson", data: geojson });
          map.addLayer({
            id: "parcelas-fill",
            type: "fill",
            source: "parcelas",
            paint: {
              "fill-color": "#000000",
              "fill-opacity": 0,
            },
          });
          map.addLayer({
            id: "parcelas-outline",
            type: "line",
            source: "parcelas",
            paint: {
              "line-color": "#000000",
              "line-width": 1.5,
            },
          });

          // Fit map to parcelas bounds
          let minLng = Infinity,
            minLat = Infinity,
            maxLng = -Infinity,
            maxLat = -Infinity;
          const scanCoords = (coords: unknown) => {
            if (Array.isArray(coords) && typeof coords[0] === "number") {
              const [lng, lat] = coords as [number, number];
              if (lng < minLng) minLng = lng;
              if (lat < minLat) minLat = lat;
              if (lng > maxLng) maxLng = lng;
              if (lat > maxLat) maxLat = lat;
            } else if (Array.isArray(coords)) {
              for (const c of coords) scanCoords(c);
            }
          };
          for (const f of geojson.features) {
            if (f.geometry && "coordinates" in f.geometry) {
              scanCoords(f.geometry.coordinates);
            }
          }
          if (Number.isFinite(minLng)) {
            map.fitBounds(
              [
                [minLng, minLat],
                [maxLng, maxLat],
              ],
              { padding: 40, maxZoom: 15 }
            );
          }
          map.addLayer({
            id: "parcelas-labels",
            type: "symbol",
            source: "parcelas",
            minzoom: 12,
            layout: {
              "text-field": labelField === "none" ? "" : ["get", labelField],
              "text-font": ["Noto Sans Regular"],
              "text-size": 11,
              "text-allow-overlap": false,
              visibility: labelField === "none" ? "none" : "visible",
            },
            paint: {
              "text-color": "#f8fafc",
              "text-halo-color": "#0f172a",
              "text-halo-width": 1.5,
            },
          });
        }
      } else if (!vectorActive && map.getLayer("parcelas-fill")) {
        if (map.getLayer("parcelas-labels")) map.removeLayer("parcelas-labels");
        map.removeLayer("parcelas-outline");
        map.removeLayer("parcelas-fill");
        map.removeSource("parcelas");
      }

      if (map.getLayer("parcelas-labels")) {
        if (labelField === "none") {
          map.setLayoutProperty("parcelas-labels", "visibility", "none");
        } else {
          map.setLayoutProperty("parcelas-labels", "visibility", "visible");
          map.setLayoutProperty("parcelas-labels", "text-field", ["get", labelField]);
        }
      }

      // Sync vector puntos-muestreo layer
      const puntosRecord = localLayers["puntos-muestreo"];
      const puntosActive = puntosRecord && activeLayerIds.includes("puntos-muestreo");

      if (puntosActive && !map.getSource("puntos-muestreo")) {
        const geojson = await getVectorGeoJson("puntos-muestreo");
        if (geojson && !map.getSource("puntos-muestreo")) {
          map.addSource("puntos-muestreo", { type: "geojson", data: geojson });
          map.addLayer({
            id: "puntos-muestreo-halo",
            type: "circle",
            source: "puntos-muestreo",
            paint: {
              "circle-radius": 13,
              "circle-color": "#f59e0b",
              "circle-opacity": 0.25,
            },
          });
          map.addLayer({
            id: "puntos-muestreo-circle",
            type: "circle",
            source: "puntos-muestreo",
            paint: {
              "circle-radius": 7.5,
              "circle-color": "#f59e0b",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2.5,
            },
          });
        }
      } else if (!puntosActive && map.getLayer("puntos-muestreo-circle")) {
        if (map.getLayer("puntos-muestreo-halo")) {
          map.removeLayer("puntos-muestreo-halo");
        }
        map.removeLayer("puntos-muestreo-circle");
        map.removeSource("puntos-muestreo");
      }
    };

    syncLayers();
  }, [localLayers, activeLayerIds, labelField]);

  useEffect(() => {
    const map = mapRef.current;
    const raw = rawGeoJsonRef.current;
    if (!map || !raw || !map.getLayer("parcelas-fill")) {
      if (colorMode === "none") onColorLegendChange?.([]);
      return;
    }

    if (colorMode === "none") {
      map.setPaintProperty("parcelas-fill", "fill-color", "#000000");
      map.setPaintProperty("parcelas-fill", "fill-opacity", 0);
      onColorLegendChange?.([]);
      return;
    }

    const valueColors = new Map<string, string>();
    const enrichedFeatures = raw.features.map((f) => {
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const row = findExcelRow(props, excelIndexRef.current, excelByLoteRef.current);
      const val = getRowFieldValue(row, colorMode);
      let color = "";
      if (val) {
        if (!valueColors.has(val)) {
          valueColors.set(
            val,
            COLOR_PALETTE[valueColors.size % COLOR_PALETTE.length]
          );
        }
        color = valueColors.get(val)!;
      }
      return {
        ...f,
        properties: {
          ...props,
          _color: color,
        },
      };
    });

    const source = map.getSource("parcelas") as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: enrichedFeatures,
    } as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);

    map.setPaintProperty("parcelas-fill", "fill-color", [
      "case",
      ["!=", ["coalesce", ["get", "_color"], ""], ""],
      ["get", "_color"],
      "#000000",
    ]);
    map.setPaintProperty("parcelas-fill", "fill-opacity", [
      "case",
      ["!=", ["coalesce", ["get", "_color"], ""], ""],
      0.55,
      0,
    ]);

    const legend: ColorLegendItem[] = Array.from(valueColors.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, color]) => ({ label, color }));
    onColorLegendChange?.(legend);
  }, [colorMode, excelVersion, activeLayerIds, onColorLegendChange]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-auto absolute bottom-3 left-3 z-10 flex max-w-xs flex-col gap-1 rounded-lg bg-slate-900/85 px-3 py-2 text-xs text-white shadow-lg backdrop-blur-sm">
        {(gpsStatus.isOffline || gpsStatus.weakNetwork) && (
          <div className="flex items-center gap-1.5 font-medium text-amber-300">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span>
              {gpsStatus.isOffline
                ? "Sin conexión a internet (GPS puede tardar)"
                : "Red móvil débil — la ubicación puede ser imprecisa"}
            </span>
          </div>
        )}
        {gpsStatus.error ? (
          <div className="flex items-center justify-between gap-2 text-red-300">
            <span>{gpsStatus.error}</span>
            <button
              type="button"
              onClick={() => geolocateRef.current?.trigger()}
              className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/25"
            >
              Reintentar
            </button>
          </div>
        ) : gpsStatus.accuracy !== null ? (
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  gpsStatus.accuracy <= 20
                    ? "bg-emerald-400"
                    : gpsStatus.accuracy <= 50
                      ? "bg-amber-400"
                      : "bg-red-400"
                }`}
              />
              <span>
                {gpsStatus.accuracy <= 20
                  ? `Precisión: ±${gpsStatus.accuracy} m`
                  : gpsStatus.accuracy <= 50
                    ? `Precisión media: ±${gpsStatus.accuracy} m`
                    : `Precisión baja: ±${gpsStatus.accuracy} m — Espera o actualiza`}
              </span>
            </div>
            {gpsStatus.accuracy > 50 && (
              <button
                type="button"
                onClick={() => geolocateRef.current?.trigger()}
                className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/25"
              >
                Actualizar
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-slate-300">
            <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />
            <span>Buscando ubicación GPS...</span>
          </div>
        )}
      </div>
    </div>
  );
}
