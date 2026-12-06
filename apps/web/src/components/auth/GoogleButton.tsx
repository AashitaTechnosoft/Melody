"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/ThemeToggle";

interface GoogleId {
  initialize(opts: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: "popup"; use_fedcm_for_button?: boolean }): void;
  renderButton(el: HTMLElement, opts: Record<string, string | number>): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

const SCRIPT = "https://accounts.google.com/gsi/client";
let loading: Promise<GoogleId> | null = null;

/** Google Identity Services, loaded once. */
function loadGoogle(): Promise<GoogleId> {
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("Google sign-in didn't load.")));
    s.onerror = () => {
      loading = null;
      reject(new Error("Google sign-in didn't load. Check your connection, or use your email."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Google's own "Continue with Google" button (its look is Google's rule). `onCredential` gets the ID
 * token to send to POST /api/auth/google.
 */
export function GoogleButton({ clientId, onCredential, onError }: { clientId: string; onCredential: (credential: string) => void; onError: (err: Error) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [theme] = useTheme();
  const [ready, setReady] = useState(false);
  // The latest handlers, so re-renders don't re-create Google's button.
  const handlers = useRef({ onCredential, onError });
  useEffect(() => {
    handlers.current = { onCredential, onError };
  });

  useEffect(() => {
    let gone = false;
    loadGoogle().then(
      (id) => {
        if (gone || !box.current) return;
        id.initialize({
          client_id: clientId,
          callback: (r) => (r.credential ? handlers.current.onCredential(r.credential) : handlers.current.onError(new Error("Google sign-in was cancelled."))),
          ux_mode: "popup",
          use_fedcm_for_button: true,
        });
        box.current.replaceChildren();
        id.renderButton(box.current, {
          type: "standard",
          theme: theme === "dark" ? "filled_black" : "outline",
          size: "large",
          text: "continue_with",
          shape: "pill",
          logo_alignment: "center",
          width: Math.min(400, Math.max(200, Math.round(box.current.getBoundingClientRect().width))),
        });
        setReady(true);
      },
      (err: Error) => !gone && handlers.current.onError(err),
    );
    return () => {
      gone = true;
    };
  }, [clientId, theme]);

  return (
    <div className="relative h-11 w-full">
      {!ready && <div className="absolute inset-0 animate-pulse rounded-full bg-fg/[0.06]" aria-hidden />}
      <div ref={box} className="flex w-full justify-center [color-scheme:normal]" />
    </div>
  );
}
