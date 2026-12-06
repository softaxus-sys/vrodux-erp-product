import * as React from "react";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DealCard } from "./deal-card";
import { formatCurrency, cn } from "@/lib/utils";
import { PIPELINE_STAGES, type DealDto as Deal } from "@/lib/crm/crm.api";
import { useMoveDealStage } from "@/hooks/crm/use-crm";
import { useCurrency } from "@/hooks/use-currency";
import { useLazyList } from "@/hooks/use-lazy-list";
import { useAuthStore } from "@/store/auth.store";

const COLUMN_PAGE = 15;

const LOSS_REASON_KEYS = ["price_too_high", "lost_to_competitor", "no_budget", "no_decision", "bad_fit", "went_silent", "other"];

const STAGE_PROBABILITY: Record<string, number> = {
  lead: 10, qualified: 30, proposal: 60, negotiation: 80, won: 100, lost: 0,
};

interface Props {
  deals: Deal[];
  onDealClick: (deal: Deal) => void;
}

export function PipelineBoard({ deals, onDealClick }: Props) {
  const { t } = useTranslation("crm");
  const moveStage = useMoveDealStage();
  const [draggedId, setDraggedId] = React.useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = React.useState<string | null>(null);
  const [stageDeals, setStageDeals] = React.useState<Deal[]>(deals);
  const [pendingLost, setPendingLost] = React.useState<{ id: string; title: string } | null>(null);
  const [lossReason, setLossReason] = React.useState("");

  // Moving a deal is an edit. Without the permission the cards are neither draggable nor given a move
  // menu — the server refuses the write anyway, so this just keeps people from trying.
  const hasRaw = useAuthStore(s => s.hasRawPermission);
  const canMove = hasRaw("crm.pipeline.edit") || hasRaw("crm.pipeline-team.edit") || hasRaw("crm.pipeline-assigned.edit");

  React.useEffect(() => { setStageDeals(deals); }, [deals]);

  // ── Horizontal scrolling ─────────────────────────────────────────────────────
  // The board is six columns wide, so on most screens the last ones (Won / Lost) sit off to the right.
  // The scroll bar lives on the board itself — not on the far bottom of a page-long column stack where
  // nobody could see it — and edge arrows plus stage chips say what is hidden and jump to it.
  const scroller = React.useRef<HTMLDivElement>(null);
  const [edge, setEdge] = React.useState({ left: false, right: false });
  const updateEdge = React.useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const x = Math.abs(el.scrollLeft);          // RTL reports negative offsets
    setEdge({ left: x > 4, right: x < max - 4 });
  }, []);
  React.useEffect(() => {
    updateEdge();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(updateEdge);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateEdge, stageDeals.length]);

  const scrollByColumns = (dir: -1 | 1) =>
    scroller.current?.scrollBy({ left: dir * 300 * (document.dir === "rtl" ? -1 : 1), behavior: "smooth" });
  const jumpTo = (stage: string) =>
    scroller.current?.querySelector(`[data-stage="${stage}"]`)
      ?.scrollIntoView({ behavior: "smooth", inline: "start", block: "nearest" });

  // While dragging, the page cannot scroll itself, so a card could never reach a stage that is off
  // screen. Nudge the board when the pointer nears either edge.
  const handleBoardDragOver = (e: React.DragEvent) => {
    const el = scroller.current;
    if (!el || !draggedId) return;
    const r = el.getBoundingClientRect();
    const zone = 90;
    if (e.clientX < r.left + zone) el.scrollLeft -= 18;
    else if (e.clientX > r.right - zone) el.scrollLeft += 18;
  };

  // Top-value deals first within each column.
  const byStage = (stage: string) =>
    stageDeals.filter(d => d.stage === stage).sort((a, b) => b.value - a.value);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    setDraggedId(id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent, stage: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDragOverStage(stage);
  };

  const handleDrop = (e: React.DragEvent, stage: string) => {
    e.preventDefault();
    if (!draggedId) return;
    const id = draggedId;
    setDraggedId(null);
    setDragOverStage(null);
    moveTo(id, stage);
  };

  // One path for every way of moving a deal (drag, next-stage button, menu), so the Lost-reason
  // prompt and the optimistic update behave identically whichever was used.
  const moveTo = (id: string, stage: string) => {
    if (!canMove) return;
    const current = stageDeals.find(d => d.id === id);
    if (!current || current.stage === stage) return;
    // Dropping into Lost — capture a loss reason before persisting.
    if (stage === "lost") {
      setLossReason("");
      setPendingLost({ id, title: current.title });
      return;
    }
    const probability = STAGE_PROBABILITY[stage] ?? current.probability;
    // optimistic update, then persist
    setStageDeals(prev => prev.map(d => d.id === id ? { ...d, stage: stage as Deal["stage"], probability } : d));
    moveStage.mutate({ id, stage, probability });
  };

  const confirmLost = () => {
    if (!pendingLost) return;
    const { id } = pendingLost;
    setStageDeals(prev => prev.map(d => d.id === id ? { ...d, stage: "lost" as Deal["stage"], probability: 0 } : d));
    moveStage.mutate({ id, stage: "lost", probability: 0, lossReason: lossReason.trim() || undefined });
    setPendingLost(null);
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDragOverStage(null);
  };

  return (
    <>
    {/* Stage strip — always in view, shows the whole pipeline at a glance and jumps to any stage. */}
    <div className="flex items-center gap-1.5 overflow-x-auto pb-2 -mt-1">
      {PIPELINE_STAGES.map(stage => {
        const n = stageDeals.filter(d => d.stage === stage.key).length;
        return (
          <button key={stage.key} type="button" onClick={() => jumpTo(stage.key)}
            className={cn("shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors hover:ring-1 hover:ring-border", stage.bg, stage.color)}>
            {t(`stage.${stage.key}`)}
            <span className="tabular-nums opacity-80">{n}</span>
          </button>
        );
      })}
    </div>

    <div className="relative">
      {/* Edge arrows + fades: tell the user there is more, and move one column on click. */}
      {edge.left && (
        <button type="button" onClick={() => scrollByColumns(-1)} aria-label={t("pipeline.boardNav.scrollLeft", { defaultValue: "Scroll left" })}
          className="absolute start-0 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-card border border-border shadow-lg flex items-center justify-center hover:bg-muted">
          <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
        </button>
      )}
      {edge.right && (
        <>
          <div className="pointer-events-none absolute end-0 top-0 bottom-3 w-14 z-10 bg-gradient-to-l from-background to-transparent rtl:bg-gradient-to-r" />
          <button type="button" onClick={() => scrollByColumns(1)} aria-label={t("pipeline.boardNav.scrollRight", { defaultValue: "Scroll right" })}
            className="absolute end-0 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-card border border-border shadow-lg flex items-center justify-center hover:bg-muted">
            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
          </button>
        </>
      )}

      {/* The board scrolls inside its own frame (sideways here, each column's cards vertically), so both
          scroll bars sit on the visible board instead of the bottom of a page-long stack. */}
      <div ref={scroller} onScroll={updateEdge} onDragOver={handleBoardDragOver}
        className="flex gap-3 overflow-x-auto overflow-y-hidden pb-3 snap-x snap-proximity scroll-smooth h-[calc(100dvh-17rem)] min-h-[440px]">
        {PIPELINE_STAGES.map(stage => (
          <BoardColumn
            key={stage.key}
            stage={stage}
            cards={byStage(stage.key)}
            isOver={dragOverStage === stage.key}
            draggedId={draggedId}
            canMove={canMove}
            onDragOver={e => handleDragOver(e, stage.key)}
            onDrop={e => handleDrop(e, stage.key)}
            onDragLeave={() => setDragOverStage(null)}
            onCardDragStart={handleDragStart}
            onCardDragEnd={handleDragEnd}
            onDealClick={onDealClick}
            onMove={moveTo}
          />
        ))}
      </div>
    </div>

    {/* Loss reason capture */}
    <AnimatePresence>
      {pendingLost && (
        <>
          <motion.div
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setPendingLost(null)}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <motion.div
            className="pointer-events-auto w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl"
            initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div>
                <h3 className="text-base font-bold">{t("pipeline.lostDialog.markLost")}</h3>
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{pendingLost.title}</p>
              </div>
              <button onClick={() => setPendingLost(null)} className="p-1.5 rounded-lg hover:bg-muted/40 text-muted-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("pipeline.lostDialog.whyLost")}</p>
              <div className="flex flex-wrap gap-1.5">
                {LOSS_REASON_KEYS.map(rk => {
                  const label = t(`pipeline.lostDialog.reason.${rk}`);
                  return (
                  <button
                    key={rk}
                    onClick={() => setLossReason(label)}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-xs font-medium border transition-colors",
                      lossReason === label ? "border-destructive bg-destructive/10 text-destructive" : "border-border text-muted-foreground hover:border-destructive/40"
                    )}
                  >
                    {label}
                  </button>
                  );
                })}
              </div>
              <textarea
                value={lossReason}
                onChange={e => setLossReason(e.target.value)}
                placeholder={t("pipeline.lostDialog.addDetail")}
                rows={3}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-destructive/30 resize-none"
              />
            </div>
            <div className="px-5 py-4 border-t border-border flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPendingLost(null)}>{t("pipeline.lostDialog.cancel")}</Button>
              <Button variant="destructive" onClick={confirmLost}>{t("pipeline.lostDialog.markAsLost")}</Button>
            </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
    </>
  );
}

type Stage = (typeof PIPELINE_STAGES)[number];

function BoardColumn({
  stage, cards, isOver, draggedId, canMove, onDragOver, onDrop, onDragLeave,
  onCardDragStart, onCardDragEnd, onDealClick, onMove,
}: {
  stage: Stage;
  cards: Deal[];
  isOver: boolean;
  draggedId: string | null;
  canMove: boolean;
  onMove: (id: string, stage: string) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onCardDragStart: (e: React.DragEvent, id: string) => void;
  onCardDragEnd: () => void;
  onDealClick: (d: Deal) => void;
}) {
  const { t } = useTranslation("crm");
  const currency = useCurrency();
  const { visible, hasMore, loadMore, shown, total } = useLazyList(cards, COLUMN_PAGE);
  const colValue = cards.reduce((s, d) => s + d.value, 0);

  return (
    <div
      data-stage={stage.key}
      className="flex flex-col flex-shrink-0 w-[17.5rem] h-full snap-start"
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={onDragLeave}
    >
      {/* Column header */}
      <div className={cn(
        "flex items-center justify-between px-3 py-2.5 rounded-xl mb-2 border transition-colors shrink-0",
        isOver ? "border-primary/40 bg-primary/5" : `${stage.bg} border-transparent`
      )}>
        <div className="flex items-center gap-2">
          <span className={cn("text-xs font-bold uppercase tracking-wide", stage.color)}>{t(`stage.${stage.key}`)}</span>
          <span className={cn("inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-full text-[10px] font-bold", stage.color, stage.bg)}>
            {total}
          </span>
        </div>
        <span className="text-[11px] font-semibold text-muted-foreground">
          {colValue > 0 ? formatCurrency(colValue, currency) : "—"}
        </span>
      </div>

      {/* Cards */}
      <div className={cn(
        "flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto overscroll-contain rounded-xl p-2 transition-colors",
        isOver && "bg-primary/3 ring-1 ring-primary/20"
      )}>
        {visible.map((deal, i) => (
          <div
            key={deal.id}
            draggable={canMove}
            onDragStart={e => onCardDragStart(e, deal.id)}
            onDragEnd={onCardDragEnd}
            className={cn("transition-opacity", draggedId === deal.id && "opacity-40")}
          >
            <DealCard deal={deal} index={i} onClick={() => onDealClick(deal)}
              onMove={canMove ? (st) => onMove(deal.id, st) : undefined} />
          </div>
        ))}

        {hasMore && (
          <Button variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground hover:text-foreground" onClick={loadMore}>
            {t("pipeline.lostDialog.showMore", { count: total - shown })}
          </Button>
        )}

        {total === 0 && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className={cn(
              "flex-1 flex items-center justify-center rounded-lg border-2 border-dashed text-xs text-muted-foreground/50 h-24",
              isOver ? "border-primary/40 text-primary" : "border-border"
            )}
          >
            {isOver ? t("pipeline.lostDialog.dropHere") : t("pipeline.lostDialog.noDeals")}
          </motion.div>
        )}
      </div>
    </div>
  );
}

