import { Suspense } from "react";

import { CabinetComparisonScreen } from "@/components/refrigeration/cabinet-comparison-screen";

export default function RefrigerationComparisonPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen place-items-center bg-[#06142a] text-sm text-slate-400">
          Підготовка порівняння вітрин…
        </main>
      }
    >
      <CabinetComparisonScreen />
    </Suspense>
  );
}
