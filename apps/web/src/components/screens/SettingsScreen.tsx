"use client";

import { useState } from "react";
import { Check, Loader2, LogIn, LogOut, Mic, Moon, RotateCcw, Sun, UserPlus } from "lucide-react";
import type { BillingInfo } from "@/lib/api";
import { creditsResetLabel, signOut, useAccount } from "@/lib/data";
import { localPrefs } from "@/lib/store";
import { recordings } from "@/lib/recordings";
import { ErrorState } from "@/components/ApiState";
import { useTheme } from "@/components/ThemeToggle";
import { Button, Notice, PageHeader, PageSkeleton, Segmented } from "@/components/ui";
import { ConfirmRow } from "@/components/voice/ConfirmRow";
import { consentUpload } from "@/components/voice/consentUpload";
import { ButtonRow, Group, LinkRow, Row } from "@/components/voice/Group";
import { InstallRow } from "@/components/pwa/InstallApp";
import { NotificationsGroup } from "@/components/pwa/Notifications";
import { PasskeysGroup } from "@/components/auth/PasskeysGroup";
import { useT } from "@/lib/i18n";

/** What Pro adds: keys in the settingsScreen area. */
const PRO_PERKS = ["perkUnlimited", "perkVoices", "perkCoach", "perkDownload"] as const;

export function SettingsScreen() {
  const t = useT("settingsScreen");
  const account = useAccount();
  const [signingOut, setSigningOut] = useState(false);
  const [cleared, setCleared] = useState(false);

  if (!account.data) {
    if (account.error) return <ErrorState error={account.error} onRetry={account.reload} title={t("loadFailed")} />;
    return <PageSkeleton />;
  }

  const { user } = account.data;
  // While billing is off (the default) SongMate is free: no plan, credits or upgrade UI.
  const billing = account.billingEnabled ? account.billing : null;

  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <PageHeader title={t("title")} />
      <div className="space-y-8">
        {cleared && <Notice>{t("cleared")}</Notice>}

        {user.isGuest ? (
          <Group title={t("account")} note={t("guestNote")}>
            <LinkRow href="/signin?mode=signup&next=/app/settings" icon={UserPlus} title={t("createAccount")} />
            <LinkRow href="/signin?next=/app/settings" icon={LogIn} title={t("signIn")} />
          </Group>
        ) : (
          <Group title={t("account")}>
            <Row
              title={user.displayName.trim() || user.email || t("passkeyUser")}
              sub={user.displayName.trim() ? (user.email ?? t("passkeyUser")) : undefined}
            />
            <ButtonRow
              icon={LogOut}
              title={t("signOut")}
              disabled={signingOut}
              trailing={signingOut ? <Loader2 className="size-4 animate-spin text-muted" /> : undefined}
              onClick={async () => {
                setSigningOut(true);
                consentUpload.clear();
                await signOut(); // the app then goes to the sign-in page
              }}
            />
          </Group>
        )}

        {!user.isGuest && <PasskeysGroup />}

        {billing && <PlanGroup billing={billing} />}

        <Group title={t("app")}>
          <InstallRow />
        </Group>

        <NotificationsGroup />

        <Appearance />

        <Group title={t("privacy")}>
          <LinkRow href="/app/profile" icon={Mic} title={t("voiceData")} />
          <ConfirmRow
            icon={RotateCcw}
            title={t("clearBrowser")}
            question={t("clearAsk")}
            confirmLabel={t("clear")}
            onConfirm={() => {
              recordings.clear();
              consentUpload.clear();
              localPrefs.reset();
              setCleared(true);
            }}
          />
        </Group>
      </div>
    </div>
  );
}

/** Plan, credits and what Pro adds. Only shown while billing is on. */
function PlanGroup({ billing }: { billing: BillingInfo }) {
  const t = useT("settingsScreen");
  const resetAt = creditsResetLabel(billing.creditsResetAt);
  const pro = billing.plan === "pro";
  const unlimited = pro || billing.unlimited;
  return (
    <Group title={t("plan")}>
      <Row
        title={pro ? t("proPlan") : t("freePlan")}
        sub={unlimited ? t("unlimited") : resetAt ? t("freePerDayTopUp", { count: billing.dailyFreeCredits, when: resetAt }) : t("freePerDay", { count: billing.dailyFreeCredits })}
        trailing={
          unlimited ? undefined : (
            <span className="shrink-0 text-sm text-muted">
              {t.rich("left", { count: <span className="text-xl font-bold text-fg tabular-nums">{billing.songCredits}</span> })}
            </span>
          )
        }
      />
      {!pro && (
        <div className="p-4">
          <p className="text-[15px] font-medium">{t("proPlan")}</p>
          <ul className="mt-3 space-y-2">
            {PRO_PERKS.map((p) => (
              <li key={p} className="flex items-start gap-2.5 text-sm">
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                {t(p)}
              </li>
            ))}
          </ul>
          {/* No checkout yet (payments aren't integrated): the plan only changes on the server. */}
          <Button className="mt-4 w-full" disabled>
            {t("upgradeSoon")}
          </Button>
        </div>
      )}
    </Group>
  );
}

function Appearance() {
  const t = useT("settingsScreen");
  const [theme, setTheme] = useTheme();
  return (
    <section>
      <h2 className="mb-3 text-xl font-bold tracking-[-0.02em]">{t("appearance")}</h2>
      <Segmented
        label={t("appearance")}
        value={theme}
        onChange={setTheme}
        options={[
          { value: "light", label: t("light"), icon: <Sun className="size-4" aria-hidden /> },
          { value: "dark", label: t("dark"), icon: <Moon className="size-4" aria-hidden /> },
        ]}
      />
    </section>
  );
}
