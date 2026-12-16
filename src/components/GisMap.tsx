"use client";

import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import { registerCogProtocol } from "@/lib/map/cogProtocol";
import { getVectorGeoJson } from "@/lib/storage/db";
import type { LocalLayerRecord } from "@/lib/storage/types";

export type ParcelLabelField = "LOTE" | "BLOQUE" | "DISTRITO" | "FINCA" | "none";

interface GisMapProps {
  center: [number, number];
  localLayers: Record<string, LocalLayerRecord>;
  activeLayerIds: string[];
  labelField: ParcelLabelField;
}

export function GisMap({
  center,
  localLayers,
  activeLayerIds,
  labelField,
}: GisMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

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
      },
      trackUserLocation: true,
      showAccuracyCircle: true,
    });
    map.addControl(geolocate, "top-right");

    map.on("load", () => {
      geolocate.trigger();
    });

    map.on("click", "parcelas-fill", (e) => {
      const feature = e.features?.[0];
      if (!feature?.properties) return;
      const p = feature.properties;
      new maplibregl.Popup()
        .setLngLat(e.lngLat)
        .setHTML(
          `<div style="color:#0f172a;font-size:12px;line-height:1.4">
            <strong>Finca:</strong> ${p.FINCA ?? "-"}<br/>
            <strong>Lote:</strong> ${p.LOTE ?? "-"}<br/>
            <strong>Bloque:</strong> ${p.BLOQUE ?? "-"}<br/>
            <strong>Distrito:</strong> ${p.DISTRITO ?? "-"}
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
          });
          map.addLayer(
            {
              id: layerId,
              type: "raster",
              source: sourceId,
              paint: { "raster-opacity": 0.9 },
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
    };

    syncLayers();
  }, [localLayers, activeLayerIds, labelField]);

  return <div ref={containerRef} className="h-full w-full" />;
}
