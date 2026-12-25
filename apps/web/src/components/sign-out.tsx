"use client";

import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

// Shown only where there is something to sign out of: a dashboard without a password has no session.
export function SignOut() {
  const router = useRouter();
  const locked = useSyncExternalStore(subscribe, () => needed, () => false);
  if (!locked) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await fetch("/api/login", { method: "DELETE" });
        router.push("/login");
      }}
    >
      Sign out
    </Button>
  );
}

let needed = false;
function subscribe(changed: () => void): () => void {
  void fetch("/api/login")
    .then((r) => r.json())
    .then((r: { password: boolean }) => { needed = r.password; changed(); }, () => {});
  return () => {};
}
