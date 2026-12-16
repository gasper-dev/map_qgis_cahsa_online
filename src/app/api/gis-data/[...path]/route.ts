import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

const ALLOWED_ROOTS = new Set(["rasters", "vectors"]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const segments = (await context.params).path;
  if (!segments || segments.length < 2 || !ALLOWED_ROOTS.has(segments[0])) {
    return NextResponse.json({ error: "Ruta no permitida" }, { status: 403 });
  }

  const baseDir = path.resolve(/*turbopackIgnore: true*/ process.cwd());
  const targetPath = path.resolve(/*turbopackIgnore: true*/ baseDir, ...segments);
  if (!targetPath.startsWith(baseDir + path.sep) || !fs.existsSync(targetPath)) {
    return NextResponse.json({ error: "Archivo no encontrado" }, { status: 404 });
  }

  const stat = fs.statSync(targetPath);
  const fileSize = stat.size;
  const contentType = targetPath.endsWith(".geojson")
    ? "application/geo+json"
    : "image/tiff";

  const range = req.headers.get("range");
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (start >= fileSize) {
        return new NextResponse(null, { status: 416 });
      }
      const stream = fs.createReadStream(targetPath, { start, end });
      return new NextResponse(stream as unknown as ReadableStream, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(end - start + 1),
          "Content-Type": contentType,
        },
      });
    }
  }

  const stream = fs.createReadStream(targetPath);
  return new NextResponse(stream as unknown as ReadableStream, {
    status: 200,
    headers: {
      "Content-Length": String(fileSize),
      "Accept-Ranges": "bytes",
      "Content-Type": contentType,
    },
  });
}
