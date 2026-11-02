import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { consumePromotionLocation } from "./promotionLink";

/** Keep the router and browser URL in sync when consuming a promotion fragment. */
export default function PromotionFragmentSync() {
  const location = useLocation();
  const navigate = useNavigate();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const current = JSON.stringify([
      location.key,
      location.pathname,
      location.search,
      location.hash,
    ]);
    if (handled.current === current) return;
    handled.current = current;
    const hash = consumePromotionLocation(location);
    if (hash === undefined || hash === location.hash) return;
    navigate(
      { pathname: location.pathname, search: location.search, hash },
      { replace: true, state: location.state, preventScrollReset: true },
    );
  }, [location, navigate]);

  return null;
}
