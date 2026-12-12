import { readFileSync } from "node:fs";

const google = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.37 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
  <path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.77 24c0-1.6.28-3.15.76-4.59l-7.98-6.19A23.99 23.99 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19z"/>
  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.46-4.92 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
</svg>`;

// Each strip has one spare wavelength. Repeat identical tiles with flat tangents
// at the join so the browser can slide the whole strip without redrawing paths.
function contours(width, count, low, high, spread) {
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const trough = Math.round(low - spread * t);
    const crest = Math.round(high + spread * t);
    const peak = Math.round(width * (0.5 + 0.13 * t));
    const edge = Math.round(width * (0.21 - 0.09 * t));
    const shoulder = Math.round(width * (0.19 + 0.1 * t));
    const opacity = index === 0 ? 0.96 : (0.1 + 0.25 * (1 - t) ** 2).toFixed(2);
    return `<path d="M0 ${trough} C${edge} ${trough} ${peak - shoulder} ${crest} ${peak} ${crest} S${width - edge} ${trough} ${width} ${trough}" opacity="${opacity}"/>`;
  }).join("");
}
const template = readFileSync(new URL("entry.html", import.meta.url), "utf8")
  .replace("<!--NEAR-->", contours(720, 36, 452, 220, 163))
  .replace("<!--FAR-->", contours(480, 19, 426, 285, 103));

function page(title, intro, label, action = "start") {
  return template
    .replace("<!--TITLE-->", title)
    .replace("<!--INTRO-->", intro)
    .replace("<!--GLYPH-->", action === "retry" ? "" : google)
    .replace("<!--LABEL-->", label)
    .replace("<!--ACTION-->", `/auth/google/${action}`);
}
export const entries = Object.freeze({
  start: page(
    "Вхід до моніторингу",
    "Увійдіть із робочого акаунта Google, щоб переглянути дані лабораторії.",
    "Продовжити через Google",
  ),
  denied: page(
    "Доступ обмежено",
    "Цей акаунт не має доступу до моніторингу. Виберіть інший або зверніться до адміністратора.",
    "Вибрати інший акаунт",
    "switch",
  ),
  expired: page(
    "Сеанс завершено",
    "Увійдіть ще раз, щоб повернутися до моніторингу.",
    "Увійти через Google",
    "switch",
  ),
  unavailable: page(
    "Вхід тимчасово недоступний",
    "Не вдалося встановити з’єднання. Спробуйте ще раз за хвилину.",
    "Спробувати ще раз",
    "retry",
  ),
});
