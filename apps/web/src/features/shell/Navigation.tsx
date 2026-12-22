import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ScrollRestoration, useLocation, useNavigationType } from "react-router";

/** Store focus by history entry, never by array index or by the contents of a note. */
export function Navigation({ children }: { children: ReactNode }) {
  const location = useLocation();
  const action = useNavigationType();
  const visits = useRef(new Map<string, {id:string; left:number}>());
  const previous = useRef(location.pathname);

  useLayoutEffect(() => {
    const active = document.querySelector<HTMLElement>("main h1");
    document.title = (active?.textContent || "Workspace") + " · kashif AI";
    if (action === "POP") {
      const visit = visits.current.get(location.key);
      if (visit) {
        const link = document.getElementById(visit.id);
        const table = link?.closest(".scroll");
        if (table) table.scrollLeft = visit.left;
        (link ?? active)?.focus({ preventScroll: true });
      }
    } else if (previous.current !== location.pathname) {
      active?.focus({ preventScroll: true });
    }
    previous.current = location.pathname;
  }, [location.key, location.pathname, action]);

  return <div className="workspace" onClickCapture={event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[id]");
    if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      visits.current.set(location.key, {id:link.id, left:link.closest(".scroll")?.scrollLeft ?? 0});
    }
  }}>
    {children}
    <ScrollRestoration />
  </div>;
}
