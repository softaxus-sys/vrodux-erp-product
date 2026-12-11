import * as React from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Opens a record when the page is reached through an alert link such as /crm/pipeline?deal={id}.
 * The parameter is removed first, so closing the drawer is not undone on the next render. Nothing is
 * cancelled on cleanup: removing the parameter re-runs this effect, which would otherwise cancel its own work.
 * `enabled` lets a page hold off, for example while another flow owns the same parameter.
 */
export function useDeepLink(param: string, onId: (id: string) => void, enabled = true) {
  const [searchParams, setSearchParams] = useSearchParams();
  React.useEffect(() => {
    if (!enabled) return;
    const id = searchParams.get(param);
    if (!id) return;
    searchParams.delete(param);
    setSearchParams(searchParams, { replace: true });
    onId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams, enabled]);
}
