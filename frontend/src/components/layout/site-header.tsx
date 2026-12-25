"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import {
  authSessionQueryKey,
  getCurrentSession,
  logout,
} from "@/features/auth/api-client";

/** Small cloths beside the banner. Rooms have a bar of their own instead. */
export function SiteHeader() {
  const pathname = usePathname();
  return pathname.startsWith("/room/") ? null : <SiteTabs pathname={pathname} />;
}

function SiteTabs({ pathname }: { pathname: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const {
    data: principal,
    errorUpdateCount,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: authSessionQueryKey,
    queryFn: getCurrentSession,
    retry: false,
    staleTime: 30_000,
  });
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      queryClient.setQueryData(authSessionQueryKey, null);
      router.replace("/");
      router.refresh();
    },
  });

  // Without an answer nobody knows who this is, so do not offer to sign in.
  const isUnknown = principal === undefined && errorUpdateCount > 0;

  function tab(href: string, label: string) {
    return (
      <Link
        aria-current={pathname === href ? "page" : undefined}
        className="tab"
        href={href}
      >
        {label}
      </Link>
    );
  }

  return (
    <header>
      <nav aria-label="Main navigation" className="tabs">
        {tab("/rules", "How to play")}
        {principal?.type === "user" &&
          principal.role === "admin" &&
          tab("/admin", "Admin")}
        {isUnknown && (
          <button
            className="tab"
            disabled={isFetching}
            onClick={() => void refetch()}
            type="button"
          >
            {isFetching ? "Checking session…" : "Retry session"}
          </button>
        )}
        {principal === null && tab("/login", "Sign in")}
        {principal && (
          <button
            className="tab"
            disabled={logoutMutation.isPending}
            onClick={() => logoutMutation.mutate()}
            type="button"
          >
            {logoutMutation.isPending ? "Signing out…" : "Sign out"}
          </button>
        )}
        {logoutMutation.isError && (
          <p className="tabs__error field__error" role="alert">
            You are still signed in. Check your connection and try again.
          </p>
        )}
      </nav>
    </header>
  );
}
