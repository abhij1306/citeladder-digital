"use client";

import { useRouter } from "next/navigation";
import { useCallback, useSyncExternalStore } from "react";

const POLL_MS = 3_000;
const idle = () => 0;

export function LiveRefresh() {
  const router = useRouter();
  const subscribe = useCallback(() => {
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [router]);
  useSyncExternalStore(subscribe, idle, idle);
  return null;
}
