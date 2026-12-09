import * as React from "react";
import { Download, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CrmExportModal } from "./crm-export-modal";

/**
 * Platform operators taking one workspace's CRM data out as a file. The choices (what, which statuses, which dates,
 * which columns) are made in a popup, so only what is chosen is exported.
 */
export function CrmExportPanel({ tenantId, tenantName }: { tenantId: string; tenantName: string }) {
  const [open, setOpen] = React.useState(false);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-bold">Export CRM data</h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          Take this workspace's leads, opportunities or accounts out as Excel, CSV or PDF — by status (for example only Won, only
          Negotiation or only Converted), by date range, and with the columns you choose. Every export is logged against your account.
        </p>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs">
        <ShieldAlert className="h-4 w-4 text-warning shrink-0 mt-0.5" />
        <p>This is the workspace's customer data. Export it only for a reason you can explain — the workspace owner's request, a migration, or a legal obligation.</p>
      </div>

      <Button className="gap-2" onClick={() => setOpen(true)}>
        <Download className="h-4 w-4" />Export…
      </Button>

      <CrmExportModal open={open} onOpenChange={setOpen} tenantId={tenantId} tenantName={tenantName} />
    </div>
  );
}
