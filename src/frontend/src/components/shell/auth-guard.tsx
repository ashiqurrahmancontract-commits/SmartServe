"use client";

/**
 * Route guard for authenticated pages (FE-2).
 *
 * Redirects to `/login` when there is no session, and to `/dashboard` when the
 * signed-in role lacks the permission a page requires. This mirrors the
 * server-side authorization so a hidden page cannot be reached by typing its
 * URL — but the API remains the real security boundary (US-K4).
 */

import { useRouter, usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { useSession } from "@/lib/session-provider";
import { can, type Permission } from "@/lib/permissions";
import { isLiveMode } from "@/lib/api-client";
import { LoadingState, ErrorState, Button } from "@/components/ui/primitives";
import { IconShield } from "@/components/ui/icons";

export function AuthGuard({
  children,
  permission,
}: {
  children: ReactNode;
  /** When provided, the role must hold this permission to view the page. */
  permission?: Permission;
}) {
  const { isAuthenticated, role, currentUser, accessToken, signOut } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  /**
   * In live mode the bearer token IS the session. It is held in memory only, so
   * a reload restores the demo user id from localStorage with no token to match
   * it. Rather than render protected screens with no credential, drop the stale
   * identity and send the user back to the login form.
   */
  const liveSessionBroken = isLiveMode && isAuthenticated && !accessToken;

  useEffect(() => {
    if (liveSessionBroken) {
      signOut();
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!isAuthenticated) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [liveSessionBroken, isAuthenticated, pathname, router, signOut]);

  if (!isAuthenticated || liveSessionBroken) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas">
        <LoadingState label="Checking your session" />
      </div>
    );
  }

  // "Forbidden" is decided only once we know who the user is, otherwise every
  // deep link would flash an access-denied screen during the redirect. It is
  // derived from the session rather than copied into state, so it can never
  // disagree with the role it was derived from.
  if (permission && role && !can(role, permission)) {
    return (
      <AccessDenied
        userName={currentUser?.name ?? "this account"}
        onBack={() => router.push("/dashboard")}
      />
    );
  }

  return <>{children}</>;
}

function AccessDenied({
  userName,
  onBack,
}: {
  userName: string;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="w-full max-w-lg">
        <ErrorState
          title="You don't have access to this page"
          description={`${userName} is signed in with a role that isn't permitted this action. If you believe this is wrong, ask the restaurant owner to review your role.`}
        />
        <div className="flex justify-center">
          <Button variant="primary" icon={<IconShield className="h-4 w-4" />} onClick={onBack}>
            Back to dashboard
          </Button>
        </div>
      </div>
    </div>
  );
}