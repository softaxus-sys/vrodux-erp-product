import * as React from "react";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { Calendar, Building2, ArrowRight, MoreHorizontal } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DealPriorityBadge } from "./deal-status-badge";
import { formatCurrency, getInitials, cn } from "@/lib/utils";
import { useCurrency } from "@/hooks/use-currency";
import { FORECAST_META, PIPELINE_STAGES, type DealDto as Deal } from "@/lib/crm/crm.api";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Props {
  deal: Deal;
  index: number;
  onClick: () => void;
  /** Move to another stage. Present only for people who may edit the deal; without it the card has no move controls. */
  onMove?: (stage: string) => void;
}

const probabilityColor = (p: number) =>
  p >= 70 ? "bg-success" : p >= 40 ? "bg-warning" : "bg-destructive";

export function DealCard({ deal, index, onClick, onMove }: Props) {
  const { t } = useTranslation("crm");
  const currency = useCurrency();
  const daysUntilClose = Math.ceil(
    (new Date(deal.expectedCloseDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  );
  const isOverdue = daysUntilClose < 0 && deal.stage !== "won" && deal.stage !== "lost";
  const isOpen = deal.stage !== "won" && deal.stage !== "lost";
  const forecastCategory = deal.forecastCategory ?? "pipeline";
  const forecast = FORECAST_META[forecastCategory] ?? FORECAST_META.pipeline;
  // The natural next step, so the common move is one tap: lead → qualified → proposal → negotiation → won.
  const order = PIPELINE_STAGES.map(s => s.key as string);
  const nextStage = isOpen ? order[order.indexOf(deal.stage) + 1] : undefined;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04 }}
      onClick={onClick}
      className={cn(
        "bg-background border border-border rounded-xl p-4 cursor-pointer",
        "hover:border-primary/40 hover:shadow-md transition-all duration-200",
        "group"
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm leading-tight line-clamp-2 group-hover:text-primary transition-colors">
            {deal.title}
          </p>
          <div className="flex items-center gap-1 mt-1 text-xs text-muted-foreground">
            <Building2 className="h-3 w-3 shrink-0" />
            <span className="truncate">{deal.company}</span>
          </div>
        </div>
        {onMove && (
          // Stops clicks reaching the card: a menu is portalled, but React still bubbles its events up
          // the component tree, so without this every menu choice would also open the drawer.
          <div className="flex items-center gap-0.5 shrink-0 -mt-1 -me-1" onClick={e => e.stopPropagation()}>
            {nextStage && (
              <button type="button"
                onClick={() => onMove(nextStage)}
                title={t("pipeline.card.moveTo", { stage: t(`stage.${nextStage}`), defaultValue: "Move to {{stage}}" })}
                aria-label={t("pipeline.card.moveTo", { stage: t(`stage.${nextStage}`), defaultValue: "Move to {{stage}}" })}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-primary/10 hover:text-primary transition-colors">
                <ArrowRight className="h-4 w-4 rtl:rotate-180" />
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button"
                  aria-label={t("pipeline.card.moveMenu", { defaultValue: "Move to a stage" })}
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={e => e.stopPropagation()}>
                <DropdownMenuLabel className="text-xs text-muted-foreground">
                  {t("pipeline.card.moveMenu", { defaultValue: "Move to a stage" })}
                </DropdownMenuLabel>
                {PIPELINE_STAGES.filter(st => st.key !== deal.stage).map(st => (
                  <DropdownMenuItem key={st.key} onSelect={() => onMove(st.key)} className="gap-2">
                    <span className={cn("h-2 w-2 rounded-full", st.key === "won" ? "bg-success" : st.key === "lost" ? "bg-destructive" : "bg-primary")} />
                    {t(`stage.${st.key}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* Value */}
      <div className="mb-3 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-bold text-foreground">
            {formatCurrency(deal.value, currency)}
          </p>
          {isOpen && (
            <p className="text-[10px] text-muted-foreground mt-0.5">
              {t("pipeline.card.weighted", { value: formatCurrency(deal.weightedValue, currency) })}
            </p>
          )}
        </div>
        <span className={cn("shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold", forecast.color, forecast.bg)}>
          {t(`forecast.${forecastCategory}`, { defaultValue: forecast.label })}
        </span>
      </div>

      {/* Probability bar */}
      <div className="mb-3">
        <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1">
          <span>{t("pipeline.card.probability")}</span>
          <span className="font-medium">{deal.probability}%</span>
        </div>
        <div className="h-1.5 bg-muted rounded-full overflow-hidden">
          <div
            className={cn("h-full rounded-full transition-all", probabilityColor(deal.probability))}
            style={{ width: `${deal.probability}%` }}
          />
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between pt-2 border-t border-border/50">
        <DealPriorityBadge priority={deal.priority} />
        <div className="flex items-center gap-2">
          <div className={cn("flex items-center gap-1 text-[10px]", isOverdue ? "text-destructive" : "text-muted-foreground")}>
            <Calendar className="h-3 w-3" />
            <span>
              {isOverdue
                ? t("pipeline.card.overdue", { days: Math.abs(daysUntilClose) })
                : daysUntilClose === 0
                ? t("pipeline.card.dueToday")
                : t("pipeline.card.daysLeft", { days: daysUntilClose })}
            </span>
          </div>
          <Avatar className="h-5 w-5">
            <AvatarFallback className="text-[8px] font-bold bg-primary/10 text-primary">
              {getInitials(deal.assignedTo)}
            </AvatarFallback>
          </Avatar>
        </div>
      </div>
    </motion.div>
  );
}

