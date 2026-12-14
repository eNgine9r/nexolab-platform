import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { CommissioningWizardScreen } from "@/components/equipment/commissioning-wizard-screen";

export default function NewEquipmentOnboardingPage() {
  return (
    <Suspense fallback={<EntryLoadingScreen title="Підготовка чернетки…" />}>
      <CommissioningWizardScreen commissioningId={null} />
    </Suspense>
  );
}
