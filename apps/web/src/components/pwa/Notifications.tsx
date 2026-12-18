"use client";

import { useState } from "react";
import { Bell, BellRing, Loader2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { disablePush, enablePush, usePushState } from "@/lib/push";
import { Button, cx } from "@/components/ui";
import { ButtonRow, Group, Row } from "@/components/voice/Group";
import { useT } from "@/lib/i18n";
import type { AppKey } from "@songmate/shared";

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative -m-2 shrink-0 p-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className={cx("relative block h-[26px] w-[44px] rounded-full transition-colors duration-150", checked ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("absolute top-[3px] size-5 rounded-full bg-white shadow-card transition-all duration-150", checked ? "left-[21px]" : "left-[3px]")} />
      </span>
    </button>
  );
}

/** Why notifications can't be turned on here (`pwaNotify` words), by state. */
const WHY_NOT: Record<string, AppKey<"pwaNotify">> = {
  unsupported: "whyUnsupported",
  "needs-install": "whyNeedsInstall",
  denied: "whyDenied",
};

/** Settings: turn notifications on or off for this browser, and send a test one. */
export function NotificationsGroup() {
  const t = useT("pwaNotify");
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const on = state === "on";

  const toggle = async (next: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      if (next) await enablePush();
      else await disablePush();
      setMsg({ text: next ? t("nowOn") : t("nowOff") });
    } catch (err) {
      setMsg({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { sent } = await api.testPush();
      setMsg(sent ? { text: t("testSent") } : { text: t("testNone"), error: true });
    } catch (err) {
      setMsg({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  const unavailable = WHY_NOT[state] ? t(WHY_NOT[state]) : undefined;
  return (
    <Group title={t("title")} note={msg ? <span className={cx(msg.error && "text-danger")}>{msg.text}</span> : unavailable}>
      <Row
        icon={Bell}
        title={t("rowTitle")}
        sub={state === "unknown" ? t("checking") : unavailable ? t("notAvailable") : on ? t("onHere") : t("offHere")}
        trailing={
          state === "on" || state === "off" ? (
            busy ? <Loader2 className="size-5 animate-spin text-muted" aria-label={t("working")} /> : <Switch checked={on} onChange={toggle} label={t("switchLabel")} />
          ) : undefined
        }
      />
      {on && <ButtonRow icon={BellRing} title={t("sendTest")} disabled={busy} onClick={test} />}
    </Group>
  );
}

/** On the "making your song" screen: one tap to be told when it's done. Shows nothing where it can't work. */
export function NotifyWhenReady({ className }: { className?: string }) {
  const t = useT("pwaNotify");
  const state = usePushState();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state === "on")
    return (
      <p className={cx("flex items-center justify-center gap-2 text-center text-[13px] text-muted", className)} role="status">
        <BellRing className="size-4 text-accent" aria-hidden /> {t("willNotify")}
      </p>
    );
  if (state !== "off") return null;
  return (
    <div className={cx("text-center", className)}>
      <Button
        variant="secondary"
        className="w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await enablePush();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Bell className="size-4" aria-hidden />} {t("notifyMe")}
      </Button>
      {error && (
        <p className="mt-2 text-[13px] text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
