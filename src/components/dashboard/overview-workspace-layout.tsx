import type { ReactNode } from "react";

interface OverviewWorkspaceLayoutProps {
  primary: ReactNode;
  attention: ReactNode;
  supporting: ReactNode;
  /**
   * #2113: the one-line healthy status of the measurement stream. On a wide screen it sits above the insights
   * column, so the sensor list starts at the top of the first window; on a phone it stays the first block.
   */
  status?: ReactNode;
}

export function OverviewWorkspaceLayout({
  primary,
  attention,
  supporting,
  status,
}: OverviewWorkspaceLayoutProps) {
  const insights = Boolean(attention || supporting);
  const statusBesidePrimary = Boolean(status) && insights;
  return (
    <section
      className={`grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-12 ${status ? "" : "mt-4"} ${
        // the status row keeps its own height; the rest of the primary column's height goes to the second row
        statusBesidePrimary ? "xl:grid-rows-[auto_1fr]" : ""
      }`}
      data-testid="overview-command-grid"
      aria-label="Основний стан системи"
    >
      {status ? (
        <div
          className={`min-w-0 ${statusBesidePrimary ? "xl:col-span-4 xl:col-start-9 xl:row-start-1" : ""}`}
          data-testid="overview-status-slot"
        >
          {status}
        </div>
      ) : null}
      <div
        className={`min-w-0 xl:col-span-8 ${
          statusBesidePrimary ? "xl:col-start-1 xl:row-span-2 xl:row-start-1" : ""
        }`}
        data-testid="overview-primary-workspace"
      >
        {primary}
      </div>
      {insights ? (
        <div
          className={`grid min-w-0 gap-4 xl:col-span-4 ${
            statusBesidePrimary ? "xl:col-start-9 xl:row-start-2" : ""
          }`}
          data-testid="overview-insights-column"
        >
          {attention ? (
            <aside className="min-w-0" data-testid="overview-attention-workspace" aria-label="Потребує уваги">
              {attention}
            </aside>
          ) : null}
          {supporting ? (
            <section
              className="min-w-0"
              data-testid="overview-secondary-grid"
              aria-label="Стан інфраструктури"
            >
              {supporting}
            </section>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
