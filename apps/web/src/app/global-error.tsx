"use client";

import { useEffect, useState } from "react";

/** When this tab last reloaded itself for an error: once, never in a loop. */
const KEY = "melody:error-reload";
const AGAIN_AFTER_MS = 60_000;

/**
 * A page that broke in the browser, most often because a new release took the old one's files away: it is loaded
 * again once by itself. If it breaks again, the person is asked. Drawn without the app's layout, words or styles.
 */
export default function GlobalError({ error }: { error: unknown }) {
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    console.error(error);
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(KEY));
      if (Date.now() - last > AGAIN_AFTER_MS) {
        sessionStorage.setItem(KEY, String(Date.now()));
        window.location.reload();
        return;
      }
    } catch {
      // No storage to remember a reload in: ask instead, so it can't loop.
    }
    queueMicrotask(() => setStuck(true));
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
        {stuck && (
          <main style={{ padding: 24 }}>
            <p>This page couldn’t load. · यह पेज नहीं खुल पाया।</p>
            <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 24px", borderRadius: 999, border: 0, background: "#e8344a", color: "#fff", fontWeight: 600 }}>
              Reload · दोबारा खोलें
            </button>
          </main>
        )}
      </body>
    </html>
  );
}
