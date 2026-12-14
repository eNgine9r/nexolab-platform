import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { CommissioningWizardScreen } from "@/components/equipment/commissioning-wizard-screen";

export default async function EquipmentOnboardingPage({
  params,
}: {
  params: Promise<{ commissioningId: string }>;
}) {
  const { commissioningId } = await params;
  return (
    <Suspense fallback={<EntryLoadingScreen title="Відкриття чернетки…" />}>
      <CommissioningWizardScreen commissioningId={commissioningId} />
    </Suspense>
  );
}
