Sí. Para tu caso recomiendo una PWA (Progressive Web App). Es una aplicación web instalable en Android y iPhone, que puede trabajar conectada o sin conexión.

La arquitectura puede funcionar exactamente como planteas: descargar los datos GIS una vez y utilizarlos localmente en futuras sesiones.

Hay una limitación importante: una PWA no puede crear libremente una carpeta en cualquier ubicación del teléfono ni explorar el almacenamiento completo. Pero puede crear su propio almacenamiento privado dentro de la aplicación.
Arquitectura propuesta
PWA – CAHSA GIS

Android · iPhone · PC
Google Drive

Repositorio de archivos GIS.
Almacenamiento local

GeoJSON, NDVI, RGB y metadatos.
MapLibre

Visualización de mapas y consulta de parcelas.
Cómo funcionaría
1. Primera apertura
   
   La aplicación comprueba si existen los datos locales.
2. No existen los datos
   
   Muestra un botón para descargar los archivos desde Google Drive.
3. Descarga
   
   Guarda los archivos en almacenamiento privado (IndexedDB u OPFS), verifica su integridad y registra la versión.
4. Próximas aperturas
   
   Comprueba los datos y abre directamente el mapa sin descargarlos nuevamente.
5. Modo offline
   
   Permite consultar los mapas, lotes y capas descargadas sin Internet.
Tecnologías recomendadas
Componente	Tecnología
Aplicación	Next.js 16
Interfaz	React 19
Instalación	PWA
Mapa	MapLibre GL JS
Vectoriales	GeoJSON
Raster	GeoTIFF / COG
Almacenamiento	IndexedDB / OPFS
Descarga	Google Drive API
Procesamiento raster	geotiff.js + Web Workers
Un detalle importante sobre Google Drive
Google Drive puede servir como repositorio inicial, pero no lo usaría como servidor de mapas permanente.

Para una aplicación de producción consideraría Cloudflare R2 o almacenamiento compatible con peticiones HTTP Range. Esto permite descargar únicamente las partes necesarias de un COG cuando sea posible.

Además, los 738 MB aproximados de tus cuatro raster actuales no deberían descargarse automáticamente en todos los teléfonos. Es mejor permitir descargar las capas que cada usuario necesita.
Así imagino la pantalla inicial
CAHSA GIS
Aplicación PWA
Datos GIS
No descargados
Necesitas descargar los datos para utilizar el mapa sin conexión.
Descargar datos GIS
Después de descargarlos podrás trabajar offline.
GeoJSON · NDVI · RGB

Versión de datos
La pantalla es una propuesta visual del flujo, no una aplicación conectada todavía.
Necesito definir una decisión de arquitectura
¿Quieres que cada usuario descargue los cuatro raster completos (aproximadamente 738 MB) o que pueda seleccionar qué capas descargar?

Recomiendo la segunda opción para ahorrar almacenamiento, datos móviles y tiempo de descarga.

si mejor po capa
Perfecto. Entonces implementaremos un sistema de descarga selectiva por capa, con almacenamiento local persistente y funcionamiento offline.
Diseño de descarga GIS
La aplicación tendrá un catálogo de capas:
CAHSA GIS – Capas disponibles
Por capa
[x] 
NDVI CAHSA

Raster · 151 MB
Disponible
[ ] 
NDVI AYSA

Raster · 142 MB
Disponible
[ ] 
RGB CAHSA

Raster · 228 MB
Disponible
[ ] 
RGB AYSA

Raster · 217 MB
Disponible
[x] 
Parcelas CAHSA

Vectorial · 4 MB
Disponible
Selección
2 capas
Copiar selecciónEjemplo visual de selección; todavía no realiza descargas.
Arquitectura definitiva
1. Next.js + React: aplicación PWA compatible con Android y iPhone.
2. MapLibre: visualización de mapas.
3. IndexedDB / OPFS: almacenamiento local de capas.
4. Google Drive: repositorio inicial de descargas.
5. Web Workers: lectura y procesamiento de raster sin bloquear la interfaz.
6. Service Worker: mantiene disponible la aplicación sin conexión.
Comportamiento inteligente
- Comprueba qué capas están descargadas.
- Comprueba su versión e integridad.
- Descarga únicamente las capas seleccionadas.
- Conserva las capas entre sesiones.
- Permite eliminar una capa para liberar espacio.
- Si no hay Internet, abre las capas disponibles localmente.
- Si una capa falta y no hay conexión, informa que no está disponible.
Importante: no basta con almacenar un GeoTIFF para mostrarlo directamente en MapLibre. Necesitaremos un adaptador de lectura raster, reproyección y renderizado. Para los COG podemos aprovechar lecturas parciales mediante HTTP Range cuando estén disponibles.
Siguiente decisión técnica
Recomiendo que la descarga tenga dos modalidades:
- Descargar: el usuario elige las capas manualmente.
- Actualizar: compara las versiones locales con el catálogo y descarga solamente las capas modificadas.
Así evitamos volver a descargar 700 MB cuando únicamente actualices el NDVI de CAHSA.

La arquitectura queda preparada para que una actualización de datos no obligue a publicar una nueva versión de la aplicación.