import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { EquipmentLayoutsScreen } from "@/components/equipment-layouts/equipment-layouts-screen";

export default function EquipmentLayoutsPage() {
  return (
    <Suspense fallback={<EntryLoadingScreen title="Підготовка каталогу схем обладнання…" />}>
      <EquipmentLayoutsScreen />
    </Suspense>
  );
}
