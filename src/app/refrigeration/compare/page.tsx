import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { CabinetComparisonScreen } from "@/components/refrigeration/cabinet-comparison-screen";

export default function RefrigerationComparisonPage() {
  return (
    <Suspense fallback={<EntryLoadingScreen title="Підготовка порівняння вітрин…" />}>
      <CabinetComparisonScreen />
    </Suspense>
  );
}
