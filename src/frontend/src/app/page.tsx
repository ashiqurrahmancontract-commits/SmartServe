"use client";

/**
 * Entry route. Sends signed-out visitors to `/login` (FE-2) and signed-in
 * staff straight to the dashboard.
 */

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useSession } from "@/lib/session-provider";
import { LoadingState } from "@/components/ui/primitives";

export default function Home() {
  const { isAuthenticated } = useSession();
  const router = useRouter();

  useEffect(() => {
    router.replace(isAuthenticated ? "/dashboard" : "/login");
  }, [isAuthenticated, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas">
      <LoadingState label="Opening SmartServe" />
    </div>
  );
}