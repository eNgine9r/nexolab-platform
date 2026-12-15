"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentProps } from "react";

import { googleLoginHref, localLoginHref } from "@/features/security/login-navigation";

function useReturnHref(build: (returnTo: string) => string, initial: string): string {
  const pathname = usePathname();
  const [loginHref, setLoginHref] = useState(initial);

  useEffect(() => {
    let active = true;
    const update = () => {
      void Promise.resolve().then(() => {
        if (!active) return;
        const location = window.location;
        setLoginHref(build(`${location.pathname}${location.search}${location.hash}`));
      });
    };
    update();
    window.addEventListener("popstate", update);
    window.addEventListener("hashchange", update);
    return () => {
      active = false;
      window.removeEventListener("popstate", update);
      window.removeEventListener("hashchange", update);
    };
  }, [pathname, build]);

  return loginHref;
}

export function LoginReturnLink(props: Omit<ComponentProps<typeof Link>, "href">) {
  return <Link {...props} href={useReturnHref(localLoginHref, "/login")} />;
}

/** A full page load: the Google handoff starts from the gateway, not from a client transition. */
export function GoogleReturnLink(props: Omit<ComponentProps<"a">, "href">) {
  return <a {...props} href={useReturnHref(googleLoginHref, "/login/google")} />;
}
