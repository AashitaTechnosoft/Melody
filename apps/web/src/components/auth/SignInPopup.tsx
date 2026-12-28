"use client";

import { lazy, Suspense, useEffect } from "react";
import { closeSignIn, useSignInWanted } from "@/components/auth/signInStore";

// Loaded the first time it is opened, so public pages don't carry the sign-in code.
const SignInDialog = lazy(() => import("@/components/auth/SignInDialog").then((m) => ({ default: m.SignInDialog })));

/** The sign-in popup, when a link asked for it (signInFirst). Once, in the root layout. */
export function SignInPopup() {
  const wanted = useSignInWanted();

  // The browser's Back closes it.
  useEffect(() => {
    if (wanted === null) return;
    window.addEventListener("popstate", closeSignIn);
    return () => window.removeEventListener("popstate", closeSignIn);
  }, [wanted]);

  if (wanted === null) return null;
  return (
    <Suspense fallback={null}>
      <SignInDialog next={wanted.next} look={wanted.look} onClose={closeSignIn} />
    </Suspense>
  );
}
