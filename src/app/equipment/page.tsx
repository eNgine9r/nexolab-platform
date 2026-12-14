import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { EquipmentRegistryScreen } from "@/components/equipment/equipment-registry-screen";

export default function EquipmentPage() {
  return (
    <Suspense fallback={<EntryLoadingScreen title="Підготовка реєстру обладнання…" />}>
      <EquipmentRegistryScreen />
    </Suspense>
  );
}
