import styles from "./signal-loader.module.css";

const trace =
  "M2 36 H32 C44 36 46 30 54 30 S64 46 74 46 S88 12 100 12 S116 60 128 60 S142 21 154 21 S166 42 176 42 S187 36 198 36 H226";

export function SignalLoader({ compact = false }: { compact?: boolean }) {
  const path = compact ? "M2 12 H5 C8 12 8 4 11 4 S14 20 17 20 S20 12 23 12 H26" : trace;
  return (
    <svg
      className={compact ? styles.compact : styles.signal}
      viewBox={compact ? "0 0 28 24" : "0 0 228 72"}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2"
    >
      <path d={path} opacity=".45" />
      <path d={path} pathLength="100" className={styles.trail} />
      {!compact && <path d={path} pathLength="100" className={styles.point} />}
    </svg>
  );
}
