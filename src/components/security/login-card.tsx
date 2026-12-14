import Image from "next/image";
import type { ReactNode } from "react";
import { Pause, Play } from "lucide-react";

import { EntryWaves } from "./entry-waves";
import { SignalLoader } from "./signal-loader";
import styles from "./login-card.module.css";

export function LoginCard({ children }: { children: ReactNode }) {
  return (
    <main className={styles.entry}>
      <section className={styles.card}>
        <div className={styles.brand}>
          <Image src="/icon.svg" unoptimized loading="eager" alt="" width={48} height={48} />
          <span>
            NEXO<span>LAB</span>
          </span>
        </div>
        {children}
      </section>
      {/* Like the standalone gateway, this control also works before hydration. */}
      <details className={styles.motion}>
        <summary>
          <Pause role="img" aria-label="Призупинити анімацію" fill="currentColor" />
          <Play role="img" aria-label="Відновити анімацію" fill="currentColor" />
        </summary>
      </details>
      <EntryWaves />
    </main>
  );
}

export function EntryStatus({
  title,
  pending,
  detail,
}: {
  title: string;
  pending: boolean;
  detail?: string | null;
}) {
  return (
    <div role="status" aria-atomic="true" className={pending ? styles.pending : undefined}>
      <h1>{title}</h1>
      {detail && <p className={styles.intro}>{detail}</p>}
      {pending && <SignalLoader />}
    </div>
  );
}

export function EntryLoadingScreen({ title }: { title: string }) {
  return (
    <LoginCard>
      <EntryStatus title={title} pending />
    </LoginCard>
  );
}
