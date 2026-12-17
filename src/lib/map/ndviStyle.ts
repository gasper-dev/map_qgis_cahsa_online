export interface NdviStop {
  value: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

// Fallback matching public/NDVI_CAHSA.qml (colorRampType="DISCRETE")
const DEFAULT_NDVI_STOPS: NdviStop[] = [
  { value: 0, r: 255, g: 255, b: 255, a: 255 },
  { value: 0.2, r: 185, g: 27, b: 6, a: 255 },
  { value: 0.3, r: 255, g: 42, b: 12, a: 255 },
  { value: 0.4, r: 255, g: 111, b: 19, a: 255 },
  { value: 0.5, r: 250, g: 186, b: 30, a: 255 },
  { value: 0.55, r: 242, g: 255, b: 42, a: 255 },
  { value: 0.6, r: 160, g: 254, b: 138, a: 255 },
  { value: 0.65, r: 15, g: 233, b: 35, a: 255 },
  { value: 0.7, r: 13, g: 181, b: 25, a: 255 },
  { value: 0.75, r: 145, g: 190, b: 254, a: 255 },
  { value: 0.8, r: 74, g: 110, b: 233, a: 255 },
  { value: 0.85, r: 40, g: 50, b: 133, a: 255 },
  { value: 0.9, r: 200, g: 27, b: 233, a: 255 },
  { value: 1, r: 105, g: 8, b: 133, a: 255 },
];

let stopsPromise: Promise<NdviStop[]> | null = null;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function parseQmlColorRamp(qmlText: string): NdviStop[] {
  const stops: NdviStop[] = [];
  const itemRegex = /<item\s+([^>]+?)\s*\/?>/g;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(qmlText)) !== null) {
    const attrs = match[1];
    const valueMatch = attrs.match(/value="([^"]+)"/);
    const colorMatch = attrs.match(/color="([^"]+)"/);
    const alphaMatch = attrs.match(/alpha="([^"]+)"/);

    if (valueMatch && colorMatch) {
      const value = parseFloat(valueMatch[1]);
      const [r, g, b] = hexToRgb(colorMatch[1]);
      const a = alphaMatch ? Math.round(parseFloat(alphaMatch[1])) : 255;
      if (Number.isFinite(value)) {
        stops.push({ value, r, g, b, a });
      }
    }
  }

  stops.sort((x, y) => x.value - y.value);
  return stops.length > 0 ? stops : DEFAULT_NDVI_STOPS;
}

export function getNdviStops(): Promise<NdviStop[]> {
  if (!stopsPromise) {
    stopsPromise = fetch("/NDVI_CAHSA.qml")
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error("QML fetch failed"))))
      .then((text) => parseQmlColorRamp(text))
      .catch(() => DEFAULT_NDVI_STOPS);
  }
  return stopsPromise;
}

export function ndviToRgba(
  val: number,
  stops: NdviStop[],
  noDataValue = -9999
): [number, number, number, number] {
  if (!Number.isFinite(val) || val === noDataValue || val < -1 || val > 1) {
    return [0, 0, 0, 0];
  }

  // QGIS DISCRETE colorrampshader: first stop where val <= stop.value
  for (let i = 0; i < stops.length; i++) {
    if (val <= stops[i].value) {
      const s = stops[i];
      return [s.r, s.g, s.b, s.a];
    }
  }

  const last = stops[stops.length - 1];
  return [last.r, last.g, last.b, last.a];
}
