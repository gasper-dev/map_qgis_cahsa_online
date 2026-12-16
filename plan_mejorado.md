# Plan Mejorado: CAHSA GIS PWA (Offline-First)

## 1. Análisis de `plan.md`

### Aciertos del plan original
- **PWA Offline-First**: Permite instalación en Android, iOS y escritorio sin pasar por tiendas de aplicaciones.
- **Descarga selectiva por capa**: Evita descargar ~775 MB de golpe en dispositivos móviles.
- **Versionado desacoplado**: Actualizar datos GIS sin necesidad de recompilar o republicar la aplicación.
- **Procesamiento en Web Workers**: Mantiene la interfaz fluida al decodificar rasters pesados.

### Vacíos y riesgos técnicos detectados
1. **Google Drive como servidor directo**:
   - Presenta bloqueos de **CORS** al descargar desde el navegador, límites de tasa y no soporta de forma confiable peticiones **HTTP Range** para streaming de COG.
   - *Solución*: Usar un almacenamiento compatible con S3 + HTTP Range + CORS (ej. **Cloudflare R2** o **Supabase Storage**) o un endpoint proxy/API en Next.js si se mantiene Google Drive como origen.
2. **Almacenamiento de archivos de 150–236 MB en navegador**:
   - IndexedDB sufre degradación de rendimiento y alto consumo de RAM al leer blobs grandes.
   - *Solución*: Priorizar **OPFS (Origin Private File System)** para los rasters `.cog.tif` (lectura por rangos de bytes sin cargar todo el archivo en RAM) y usar **IndexedDB** solo para metadatos, catálogo y GeoJSON. Solicitar `navigator.storage.persist()` para evitar que el navegador borre datos en iOS/Android.
3. **Renderizado de COG en MapLibre GL JS**:
   - MapLibre no lee `.cog.tif` nativamente. Se requiere registrar un protocolo personalizado (`maplibregl.addProtocol`) respaldado por un **Web Worker** con `geotiff.js` que genere tiles PNG/ImageBitmap bajo demanda.
   - Es crítico estandarizar los COG en **EPSG:3857** (o EPSG:4326) desde QGIS/GDAL para evitar reproyección costosa en el cliente, y definir **estilos por tipo de banda** (ej. rampa de color para NDVI de 1 banda vs. renderizado directo para RGB).
4. **Mapa base (Basemap) en modo offline**:
   - El plan original no contempla qué se ve debajo de las parcelas cuando no hay internet.
   - *Solución*: Incluir un estilo base ligero offline (fondo neutro + cuadrícula o límites vectoriales cacheados) y cachear tiles base consultados mediante Service Worker.
5. **Tamaños reales observados en el workspace**:
   - `NDVI_06122026_aysa.cog.tif`: 149 MB
   - `NDVI_06122026_cahsa.cog.tif`: 167 MB
   - `RGB_06122026_aysa.cog.tif`: 223 MB
   - `RGB_06122026_cahsa.cog.tif`: 236 MB
   - `CAHSA.geojson`: 4.2 MB
   - **Total**: ~779.2 MB.

---

## 2. Arquitectura Mejorada

### Stack Tecnológico
- **Framework**: Next.js 16 (App Router) + React 19 + TypeScript.
- **PWA / Offline**: Serwist (o `@serwist/next`) para Service Worker, caché de app shell y soporte offline.
- **Mapa**: MapLibre GL JS.
- **Almacenamiento**:
  - **OPFS**: Archivos raster `.cog.tif` (lectura aleatoria por chunks).
  - **IndexedDB** (`idb`): Catálogo local, estado de descargas, versiones y `CAHSA.geojson`.
- **Procesamiento Raster**: `geotiff.js` dentro de un **Web Worker** dedicado + protocolo `local-cog://` en MapLibre.
- **Origen de datos**: `catalog.json` remoto + archivos alojados en almacenamiento con CORS y HTTP Range (Cloudflare R2 recomendado; Google Drive solo vía proxy si es requisito estricto).

### Contrato del Catálogo (`catalog.json`)
```json
{
  "version": "2026.12.06",
  "layers": [
    {
      "id": "ndvi-cahsa",
      "name": "NDVI CAHSA",
      "type": "raster-ndvi",
      "url": "https://.../NDVI_06122026_cahsa.cog.tif",
      "sizeBytes": 175112192,
      "version": "2026-12-06",
      "sha256": "...",
      "bbox": [-88.0, 15.0, -87.0, 16.0],
      "crs": "EPSG:3857"
    }
  ]
}
```

---

## 3. Flujos Clave de la Aplicación

1. **Verificación inicial y cuotas**:
   - Al abrir, consulta `navigator.storage.estimate()` y solicita `navigator.storage.persist()`.
   - Lee IndexedDB/OPFS para saber qué capas están completas y válidas.
2. **Gestor de Descargas y Actualizaciones**:
   - Muestra catálogo con tamaño real, estado (`Disponible`, `Descargada`, `Actualización disponible`, `Error`).
   - Descarga por streaming (`ReadableStream`) escribiendo directamente a OPFS con barra de progreso, botón de cancelar y limpieza automática de archivos corruptos/incompletos.
   - Botón **Actualizar todo** que solo descarga capas cuya `version` o `sha256` cambió.
   - Botón **Eliminar capa** para liberar espacio en el teléfono.
3. **Visor MapLibre Offline-First**:
   - Carga `CAHSA.geojson` como capa vectorial interactiva (clic en parcela muestra atributos en panel/popup).
   - Carga las capas COG descargadas mediante `local-cog://{layerId}/{z}/{x}/{y}`.
   - Si una capa no está descargada y no hay red, la deshabilita en el selector de capas con aviso claro.

---

## 4. Plan de Implementación por Fases

### Fase 1: Preparación de Datos y Entorno
- Verificar CRS, overviews y compresión de los 4 `.cog.tif` en `rasters/` y estructura de propiedades de `vectors/CAHSA.geojson`.
- Definir `catalog.json` inicial.

### Fase 2: Base PWA y Almacenamiento Local
- Inicializar proyecto Next.js + TypeScript + Tailwind CSS.
- Configurar Service Worker (PWA instalable, app shell offline).
- Implementar capa de almacenamiento (`opfs.ts` + `db.ts` con IndexedDB) y verificador de cuota/persistencia.

### Fase 3: Motor de Descargas y Catálogo
- Implementar servicio de descarga con `fetch` + `ReadableStream` hacia OPFS, cálculo de progreso y verificación de integridad.
- Construir UI del gestor de capas (seleccionar, descargar, actualizar, eliminar).

### Fase 4: Visor MapLibre + Protocolo COG Offline
- Implementar Web Worker con `geotiff.js` para leer tiles desde OPFS.
- Registrar protocolo `local-cog://` en MapLibre con soporte para:
  - Rasters RGB.
  - Rasters NDVI (aplicación de rampa de color).
- Cargar `CAHSA.geojson` con simbología, selección y popup de atributos.

### Fase 5: Pruebas Offline y Móvil
- Probar instalación PWA y funcionamiento completo en modo avión (Android Chrome / iOS Safari).
- Validar consumo de memoria al activar/desactivar múltiples capas COG.
