"use client";

import { useEffect, useState } from "react";

const PENDING_UPDATE_KEY = "pwa_update_pending";

export function PwaRegistrar() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [hasPendingUpdate, setHasPendingUpdate] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const markPendingUpdate = (worker: ServiceWorker | null) => {
    if (worker) {
      setWaitingWorker(worker);
    }
    setHasPendingUpdate(true);
    try {
      localStorage.setItem(PENDING_UPDATE_KEY, "1");
    } catch {
      // Ignore storage access errors
    }
  };

  useEffect(() => {
    try {
      if (localStorage.getItem(PENDING_UPDATE_KEY) === "1") {
        setHasPendingUpdate(true);
      }
    } catch {
      // Ignore storage access errors
    }

    if (!("serviceWorker" in navigator)) return;

    let refreshing = false;
    const onControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    let registrationRef: ServiceWorkerRegistration | null = null;

    const checkForUpdates = () => {
      registrationRef?.update().catch(() => {
        // Ignore offline/network errors when checking for SW updates
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkForUpdates();
      }
    };

    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((registration) => {
        registrationRef = registration;
        checkForUpdates();

        if (registration.waiting) {
          markPendingUpdate(registration.waiting);
        }

        registration.addEventListener("updatefound", () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (
              newWorker.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              markPendingUpdate(newWorker);
            }
          });
        });
      })
      .catch((err) => {
        console.warn("Service Worker registration failed:", err);
      });

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", checkForUpdates);

    return () => {
      navigator.serviceWorker.removeEventListener(
        "controllerchange",
        onControllerChange
      );
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", checkForUpdates);
    };
  }, []);

  const handleUpdate = async () => {
    if (isUpdating || (!waitingWorker && !hasPendingUpdate)) return;
    setIsUpdating(true);

    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }

      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        // Ignore storage access errors
      }

      if ("indexedDB" in window && typeof indexedDB.databases === "function") {
        try {
          const dbs = await indexedDB.databases();
          await Promise.all(
            dbs
              .map((db) => db.name)
              .filter((name): name is string => Boolean(name))
              .map(
                (name) =>
                  new Promise<void>((resolve) => {
                    const req = indexedDB.deleteDatabase(name);
                    req.onsuccess = () => resolve();
                    req.onerror = () => resolve();
                    req.onblocked = () => resolve();
                  })
              )
          );
        } catch {
          // Ignore IndexedDB errors
        }
      }

      if (navigator.storage && typeof navigator.storage.getDirectory === "function") {
        try {
          const root = await navigator.storage.getDirectory();
          const entries: string[] = [];
          // @ts-expect-error - entries() is available on FileSystemDirectoryHandle
          for await (const [name] of root.entries()) {
            entries.push(name);
          }
          await Promise.all(
            entries.map((name) => root.removeEntry(name, { recursive: true }))
          );
        } catch {
          // Ignore OPFS errors
        }
      }
    } finally {
      if (waitingWorker) {
        waitingWorker.postMessage({ type: "SKIP_WAITING" });
      } else {
        window.location.reload();
      }
    }
  };

  if (!waitingWorker && !hasPendingUpdate) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 text-sm text-slate-100 shadow-lg backdrop-blur">
      <span>Nueva versión disponible</span>
      <button
        type="button"
        disabled={isUpdating}
        onClick={handleUpdate}
        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
      >
        {isUpdating ? "Actualizando..." : "Actualizar"}
      </button>
    </div>
  );
}
