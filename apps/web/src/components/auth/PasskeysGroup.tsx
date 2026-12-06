"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { api, errorMessage, type PasskeyInfo } from "@/lib/api";
import { Notice } from "@/components/ui";
import { ButtonRow, Group, Row } from "@/components/voice/Group";
import { addPasskey, passkeyCancelled, passkeysSupported } from "./passkey";

const noSubscribe = () => () => {};
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Settings: the account's passkeys, adding one (sign in with face, fingerprint or screen lock) and removing one. */
export function PasskeysGroup() {
  const supported = useSyncExternalStore(noSubscribe, passkeysSupported, () => false);
  const [keys, setKeys] = useState<PasskeyInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.passkeys().then(setKeys, (err) => setError(errorMessage(err))), []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!supported && !keys?.length) return null;

  const add = async () => {
    setError(null);
    setBusy("add");
    try {
      await addPasskey();
      await load();
    } catch (err) {
      if (!passkeyCancelled(err)) setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    setBusy(id);
    try {
      await api.deletePasskey(id);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Group title="Passkeys" note="Sign in with your face, fingerprint or screen lock instead of a code or password.">
      {keys?.map((k, i) => (
        <Row
          key={k.id}
          icon={KeyRound}
          title={`Passkey ${i + 1}`}
          sub={`Added ${when(k.createdAt)}${k.lastUsedAt ? ` · last used ${when(k.lastUsedAt)}` : ""}`}
          trailing={
            <button
              type="button"
              onClick={() => remove(k.id)}
              disabled={busy !== null}
              aria-label={`Remove passkey ${i + 1}`}
              className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-danger/[0.08] hover:text-danger disabled:opacity-50"
            >
              {busy === k.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            </button>
          }
        />
      ))}
      {supported && (
        <ButtonRow
          icon={Plus}
          title={keys?.length ? "Add another passkey" : "Add a passkey"}
          disabled={busy !== null}
          trailing={busy === "add" ? <Loader2 className="size-4 animate-spin text-muted" /> : undefined}
          onClick={add}
        />
      )}
      {error && (
        <div className="px-4 py-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
    </Group>
  );
}
