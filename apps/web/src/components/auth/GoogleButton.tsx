"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "@/components/ThemeToggle";
import { useLang } from "@/lib/i18n";
import { tr } from "@/lib/words";

type GisButtonOptions = {
  type: "standard";
  theme: "outline" | "filled_black";
  size: "large";
  shape: "pill" | "rectangular";
  text: "continue_with" | "signup_with";
  logo_alignment: "center";
  width: number;
  /** The button's language (Google writes its own words). */
  locale: string;
};

type Gis = {
  accounts: {
    id: {
      initialize(o: {
        client_id: string;
        callback: (r: { credential?: string }) => void;
        ux_mode: "popup";
        auto_select: boolean;
        cancel_on_tap_outside: boolean;
        use_fedcm_for_button: boolean;
      }): void;
      renderButton(el: HTMLElement, o: GisButtonOptions): void;
    };
  };
};

declare global {
  interface Window {
    google?: Gis;
  }
}

const GIS_SRC = "https://accounts.google.com/gsi/client";
let loading: Promise<Gis> | null = null;

/** Google Identity Services, loaded once. */
function loadGis(): Promise<Gis> {
  loading ??= new Promise<Gis>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google);
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => (window.google?.accounts?.id ? resolve(window.google) : reject(new Error("Google sign-in did not load")));
    s.onerror = () => reject(new Error("Google sign-in did not load"));
    document.head.appendChild(s);
  }).catch((err) => {
    loading = null; // try again next time
    throw err;
  });
  return loading;
}

/**
 * Google's own "Continue with Google" button (their rules say to use it as it is). It hands back an
 * ID token, which the API checks and signs in with.
 */
export function GoogleButton({
  clientId,
  mode,
  onCredential,
  onError,
  shape = "pill",
}: {
  clientId: string;
  mode: "login" | "signup";
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
  /** Google's two shapes: square corners where the buttons beside it have them. */
  shape?: "pill" | "rectangular";
}) {
  const box = useRef<HTMLDivElement>(null);
  const [theme] = useTheme();
  const { shown: lang } = useLang();
  const handlers = useRef({ onCredential, onError });
  useEffect(() => {
    handlers.current = { onCredential, onError };
  });

  useEffect(() => {
    let cancelled = false;
    loadGis().then(
      (gis) => {
        const el = box.current;
        if (cancelled || !el) return;
        gis.accounts.id.initialize({
          client_id: clientId,
          callback: (r) =>
            r.credential ? handlers.current.onCredential(r.credential) : handlers.current.onError(tr("signin", "googleUnfinished")),
          ux_mode: "popup",
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_button: true,
        });
        el.replaceChildren();
        gis.accounts.id.renderButton(el, {
          type: "standard",
          theme: theme === "dark" ? "filled_black" : "outline",
          size: "large",
          shape,
          text: mode === "signup" ? "signup_with" : "continue_with",
          logo_alignment: "center",
          width: Math.round(Math.min(400, Math.max(200, el.offsetWidth))),
          locale: lang,
        });
      },
      () => {
        if (!cancelled) handlers.current.onError(tr("signin", "googleNoLoad"));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [clientId, mode, theme, lang, shape]);

  return <div ref={box} className={`flex w-full items-center justify-center ${shape === "pill" ? "min-h-11" : "min-h-10"}`} />;
}
