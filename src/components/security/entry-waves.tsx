import styles from "./login-card.module.css";

// The Google gateway is a self-contained document. Keep these paths in sync
// with its entry.mjs without pulling the Node template reader into the browser.
function contours(width: number, count: number, low: number, high: number, spread: number) {
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const trough = Math.round(low - spread * t);
    const crest = Math.round(high + spread * t);
    const peak = Math.round(width * (0.5 + 0.13 * t));
    const edge = Math.round(width * (0.21 - 0.09 * t));
    const shoulder = Math.round(width * (0.19 + 0.1 * t));
    return (
      <path
        key={index}
        d={`M0 ${trough} C${edge} ${trough} ${peak - shoulder} ${crest} ${peak} ${crest} S${width - edge} ${trough} ${width} ${trough}`}
        opacity={index === 0 ? 0.96 : (0.1 + 0.25 * (1 - t) ** 2).toFixed(2)}
      />
    );
  });
}

// Compute once, repeat one extra wavelength so only the two strips translate.
const far = contours(480, 19, 426, 285, 103);
const near = contours(720, 36, 452, 220, 163);

export function EntryWaves() {
  return (
    <div className={styles.signal} aria-hidden="true">
      <svg className={styles.far} viewBox="0 0 1920 680" preserveAspectRatio="none" fill="none">
        <defs>
          <linearGradient id="entry-echo">
            <stop stopColor="#3474f5" />
            <stop offset=".5" stopColor="#3589ff" />
            <stop offset="1" stopColor="#3474f5" />
          </linearGradient>
          <g id="entry-ripples" stroke="url(#entry-echo)">
            {far}
          </g>
        </defs>
        {[0, 480, 960, 1440].map((x) => (
          <use key={x} href="#entry-ripples" x={x} />
        ))}
      </svg>
      <svg className={styles.near} viewBox="0 0 2160 680" preserveAspectRatio="none" fill="none">
        <defs>
          <linearGradient id="entry-wave">
            <stop stopColor="#2d78ff" />
            <stop offset=".5" stopColor="#38e0ff" />
            <stop offset="1" stopColor="#2d78ff" />
          </linearGradient>
          <radialGradient id="entry-halo">
            <stop stopColor="#76ffff" stopOpacity=".7" />
            <stop offset=".22" stopColor="#00b9ff" stopOpacity=".38" />
            <stop offset="1" stopColor="#1161ff" stopOpacity="0" />
          </radialGradient>
          <g id="entry-dot">
            <circle r="28" fill="url(#entry-halo)" />
            <circle r="9" stroke="#81eaff" strokeOpacity=".4" />
            <circle r="3.3" fill="#dcffff" />
          </g>
          <g id="entry-trace">
            <g stroke="url(#entry-wave)">{near}</g>
            <path stroke="#7fdaff" strokeDasharray="2 6" opacity=".3" d="M360 97v480 M0 166v408" />
            <use href="#entry-dot" x="360" y="220" />
            <use href="#entry-dot" transform="translate(0,452) scale(.72)" />
          </g>
        </defs>
        <g transform="translate(-108,0)">
          {[0, 720, 1440, 2160].map((x) => (
            <use key={x} href="#entry-trace" x={x} />
          ))}
        </g>
      </svg>
    </div>
  );
}
