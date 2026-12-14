import { Suspense } from "react";

import { EntryLoadingScreen } from "@/components/security/login-card";
import { LiveScreen } from "@/components/live/live-screen";

export default function LivePage() {
  return (
    <Suspense fallback={<EntryLoadingScreen title="Підготовка сторінки «Графіки»…" />}>
      <LiveScreen />
    </Suspense>
  );
}
