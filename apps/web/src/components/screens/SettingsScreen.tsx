"use client";

import { useState } from "react";
import { BarChart3, Check, Loader2, LogIn, LogOut, Mic, Moon, RotateCcw, Sun } from "lucide-react";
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

const PRO_PERKS = ["Unlimited songs", "Studio-quality AI voices & stems", "Full coach plan + weekly reports", "Download songs and takes"];

export function SettingsScreen() {
  const account = useAccount();
  const [signingOut, setSigningOut] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  if (!account.data) {
    if (account.error) return <ErrorState error={account.error} onRetry={account.reload} title="Couldn't load your account" />;
    return <PageSkeleton />;
  }

  const { user } = account.data;
  // While billing is off (the default) SongMate is free: no plan, credits or upgrade UI.
  const billing = account.billingEnabled ? account.billing : null;

  return (
    <div className="animate-fade-up mx-auto max-w-2xl">
      <PageHeader title="Settings" />
      <div className="space-y-8">
        {msg && <Notice>{msg}</Notice>}

        {user.isGuest ? (
          <Group title="Account" note="You're a guest. Sign up to keep your songs, takes and voice profile.">
            <LinkRow href="/signin?next=/app/settings" icon={LogIn} title="Sign in or create an account" sub="With Google, a passkey or your email" />
          </Group>
        ) : (
          <Group title="Account">
            <Row title={user.displayName || user.email || "Signed in"} sub={user.displayName ? user.email : undefined} />
            <ButtonRow
              icon={LogOut}
              title="Sign out"
              disabled={signingOut}
              trailing={signingOut ? <Loader2 className="size-4 animate-spin text-muted" /> : undefined}
              onClick={async () => {
                setSigningOut(true);
                consentUpload.clear();
                await signOut();
                setSigningOut(false);
                setMsg("Signed out. You're back on the guest account.");
              }}
            />
            {account.data.admin && <LinkRow href="/app/admin" icon={BarChart3} title="Sign-ups and sign-ins" sub="Admin" />}
          </Group>
        )}

        {!user.isGuest && <PasskeysGroup />}

        {billing && <PlanGroup billing={billing} />}

        <Group title="App">
          <InstallRow />
        </Group>

        <NotificationsGroup />

        <Appearance />

        <Group title="Privacy">
          <LinkRow href="/app/profile" icon={Mic} title="Your voice data" />
          <ConfirmRow
            icon={RotateCcw}
            title="Clear this browser"
            question="Clear takes that aren't uploaded yet and the key saved for each song from this browser? Everything saved to your account stays."
            confirmLabel="Clear"
            onConfirm={() => {
              recordings.clear();
              consentUpload.clear();
              localPrefs.reset();
              setMsg("This browser was cleared.");
            }}
          />
        </Group>
      </div>
    </div>
  );
}

/** Plan, credits and what Pro adds. Only shown while billing is on. */
function PlanGroup({ billing }: { billing: BillingInfo }) {
  const resetAt = creditsResetLabel(billing.creditsResetAt);
  const pro = billing.plan === "pro";
  const unlimited = pro || billing.unlimited;
  return (
    <Group title="Plan">
      <Row
        title={pro ? "Melody Pro" : "Free plan"}
        sub={unlimited ? "Unlimited songs." : `${billing.dailyFreeCredits} free songs a day${resetAt ? `, next top-up ${resetAt}` : ""}.`}
        trailing={
          unlimited ? undefined : (
            <span className="shrink-0 text-sm text-muted">
              <span className="text-xl font-bold text-fg tabular-nums">{billing.songCredits}</span> left
            </span>
          )
        }
      />
      {!pro && (
        <div className="p-4">
          <p className="text-[15px] font-medium">Melody Pro</p>
          <ul className="mt-3 space-y-2">
            {PRO_PERKS.map((p) => (
              <li key={p} className="flex items-start gap-2.5 text-sm">
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
          {/* No checkout yet (payments aren't integrated): the plan only changes on the server. */}
          <Button className="mt-4 w-full" disabled>
            Upgrade to Pro (coming soon)
          </Button>
        </div>
      )}
    </Group>
  );
}

function Appearance() {
  const [theme, setTheme] = useTheme();
  return (
    <section>
      <h2 className="mb-3 text-xl font-bold tracking-[-0.02em]">Appearance</h2>
      <Segmented
        label="Appearance"
        value={theme}
        onChange={setTheme}
        options={[
          { value: "light", label: "Light", icon: <Sun className="size-4" aria-hidden /> },
          { value: "dark", label: "Dark", icon: <Moon className="size-4" aria-hidden /> },
        ]}
      />
    </section>
  );
}
