import { useEffect, useState } from "react";

export interface RouteLocation {
  pathname: string;
  search: string;
  hash: string;
}

function getLocation(): RouteLocation {
  return {
    pathname: window.location.pathname || "/",
    search: window.location.search || "",
    hash: window.location.hash || "",
  };
}

/** Navigate via History API and notify subscribed route listeners. */
export function navigateTo(target: string): void {
  const url = new URL(target, window.location.origin);
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  if (next !== current) {
    window.history.pushState(null, "", next);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  if (url.hash) {
    const id = url.hash.slice(1);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    });
  } else {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}

/** Subscribe to browser path/query/hash changes. */
export function useRouteLocation(): RouteLocation {
  const [loc, setLoc] = useState<RouteLocation>(getLocation);

  useEffect(() => {
    const sync = () => setLoc(getLocation());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  return loc;
}
