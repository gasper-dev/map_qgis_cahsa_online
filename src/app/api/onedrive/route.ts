import { NextRequest, NextResponse } from "next/server";

const ALLOWED_HOST_RE = /(^|\.)(sharepoint\.com|onedrive\.live\.com|1drv\.ms)$/i;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_SHAREPOINT_BASE =
  "https://cahsahon-my.sharepoint.com/personal/gtabora_cahsa_hn";

function buildOneDriveDownloadUrl(
  urlParam: string | null,
  uniqueIdParam: string | null
): URL | null {
  if (uniqueIdParam) {
    const id = uniqueIdParam.trim();
    if (!UUID_RE.test(id)) return null;
    return new URL(
      `${DEFAULT_SHAREPOINT_BASE}/_layouts/15/download.aspx?UniqueId=${encodeURIComponent(
        id
      )}`
    );
  }

  if (!urlParam) return null;
  let parsed: URL;
  try {
    parsed = new URL(urlParam.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" || !ALLOWED_HOST_RE.test(parsed.hostname)) {
    return null;
  }

  if (parsed.pathname.endsWith("/_layouts/15/embed.aspx")) {
    parsed.pathname = parsed.pathname.replace(
      "/_layouts/15/embed.aspx",
      "/_layouts/15/download.aspx"
    );
  } else if (
    !parsed.pathname.endsWith("/_layouts/15/download.aspx") &&
    !parsed.searchParams.has("download")
  ) {
    parsed.searchParams.set("download", "1");
  }

  return parsed;
}

export async function GET(req: NextRequest) {
  const targetUrl = buildOneDriveDownloadUrl(
    req.nextUrl.searchParams.get("url"),
    req.nextUrl.searchParams.get("uniqueId")
  );

  if (!targetUrl) {
    return NextResponse.json(
      { error: "URL o UniqueId de OneDrive/SharePoint inválido" },
      { status: 400 }
    );
  }

  const upstreamHeaders: HeadersInit = {};
  const range = req.headers.get("range");
  if (range) {
    upstreamHeaders["Range"] = range;
  }

  let upstreamRes: Response;
  try {
    let currentUrl = targetUrl.toString();
    const cookies = new Map<string, string>();
    let redirects = 0;

    while (true) {
      const headers: Record<string, string> = {
        ...upstreamHeaders,
        "User-Agent": "Mozilla/5.0",
      };
      if (cookies.size > 0) {
        headers["Cookie"] = Array.from(cookies.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join("; ");
      }

      upstreamRes = await fetch(currentUrl, {
        headers,
        redirect: "manual",
        signal: req.signal,
      });

      const setCookies = upstreamRes.headers.getSetCookie?.() ?? [];
      for (const sc of setCookies) {
        const pair = sc.split(";")[0];
        const eqIdx = pair.indexOf("=");
        if (eqIdx > 0) {
          cookies.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
        }
      }

      if (
        upstreamRes.status >= 300 &&
        upstreamRes.status < 400 &&
        upstreamRes.headers.get("location")
      ) {
        if (redirects >= 10) {
          return NextResponse.json(
            { error: "Demasiadas redirecciones en OneDrive/SharePoint." },
            { status: 502 }
          );
        }
        const nextUrl = new URL(
          upstreamRes.headers.get("location")!,
          currentUrl
        );
        if (nextUrl.hostname.includes("login.microsoftonline.com")) {
          return NextResponse.json(
            {
              error:
                "OneDrive/SharePoint requiere inicio de sesión. Verifica que el archivo esté compartido como 'Cualquier persona con el enlace'.",
            },
            { status: 403 }
          );
        }
        currentUrl = nextUrl.toString();
        redirects++;
        continue;
      }

      break;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const cause =
      err instanceof Error && err.cause
        ? ` (${err.cause instanceof Error ? err.cause.message : String(err.cause)})`
        : "";
    return NextResponse.json(
      { error: `No se pudo conectar con OneDrive/SharePoint: ${message}${cause}` },
      { status: 502 }
    );
  }

  if (!upstreamRes.ok && upstreamRes.status !== 206) {
    return NextResponse.json(
      { error: `Error de OneDrive/SharePoint (HTTP ${upstreamRes.status})` },
      { status: upstreamRes.status }
    );
  }

  const contentType = upstreamRes.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    return NextResponse.json(
      {
        error:
          "OneDrive/SharePoint devolvió HTML en lugar del archivo. Verifica que el archivo esté compartido como 'Cualquier persona con el enlace'.",
      },
      { status: 403 }
    );
  }

  const headers = new Headers();
  headers.set("Content-Type", contentType || "application/octet-stream");
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const val = upstreamRes.headers.get(h);
    if (val) headers.set(h, val);
  }

  return new NextResponse(upstreamRes.body, {
    status: upstreamRes.status,
    headers,
  });
}
