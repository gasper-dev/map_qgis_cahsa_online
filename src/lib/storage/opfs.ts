import type { StorageQuotaInfo } from "./types";

const OPFS_FOLDER = "cahsa-gis-rasters";

async function getRastersDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_FOLDER, { create: true });
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "storage" in navigator &&
    typeof navigator.storage.getDirectory === "function"
  );
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return false;
  }
  try {
    const already = await navigator.storage.persisted();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageEstimate(): Promise<StorageQuotaInfo> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { usageBytes: 0, quotaBytes: 0, persisted: false };
  }
  const [estimate, persisted] = await Promise.all([
    navigator.storage.estimate(),
    navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false),
  ]);
  return {
    usageBytes: estimate.usage ?? 0,
    quotaBytes: estimate.quota ?? 0,
    persisted,
  };
}

export async function writeStreamToOpfs(
  fileName: string,
  stream: ReadableStream<Uint8Array>,
  onBytesWritten?: (bytes: number) => void,
  signal?: AbortSignal
): Promise<number> {
  const dir = await getRastersDir();
  const tempName = `${fileName}.part`;
  const tempHandle = await dir.getFileHandle(tempName, { create: true });
  const writable = await tempHandle.createWritable();
  const reader = stream.getReader();
  let totalBytes = 0;
  let lastReport = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Descarga cancelada", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        await writable.write(value as BufferSource);
        totalBytes += value.byteLength;
        const now = performance.now();
        if (now - lastReport >= 150) {
          lastReport = now;
          onBytesWritten?.(totalBytes);
        }
      }
    }
    onBytesWritten?.(totalBytes);
    await writable.close();

    // Move .part to final file by copying/renaming if move() is supported, else write directly
    if ("move" in tempHandle && typeof (tempHandle as FileSystemFileHandle & { move: (name: string) => Promise<void> }).move === "function") {
      await (tempHandle as FileSystemFileHandle & { move: (name: string) => Promise<void> }).move(fileName);
    } else {
      const file = await tempHandle.getFile();
      const finalHandle = await dir.getFileHandle(fileName, { create: true });
      const finalWritable = await finalHandle.createWritable();
      await finalWritable.write(file);
      await finalWritable.close();
      await dir.removeEntry(tempName);
    }

    return totalBytes;
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore
    }
    try {
      await dir.removeEntry(tempName);
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function getOpfsFile(fileName: string): Promise<File | null> {
  try {
    const dir = await getRastersDir();
    const handle = await dir.getFileHandle(fileName);
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function deleteOpfsFile(fileName: string): Promise<void> {
  try {
    const dir = await getRastersDir();
    await dir.removeEntry(fileName);
  } catch {
    // ignore if missing
  }
}
