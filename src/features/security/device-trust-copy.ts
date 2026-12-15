import type { DeviceTrustNotice } from "./local-auth";

/** «на 1 день», «на 3 дні», «на 30 днів». */
export function trustDaysLabel(days: number): string {
  const lastTwo = days % 100;
  const last = days % 10;
  const word =
    lastTwo >= 11 && lastTwo <= 14 ? "днів" : last === 1 ? "день" : last >= 2 && last <= 4 ? "дні" : "днів";
  return `${days} ${word}`;
}

export const REMEMBER_HINT = "Вмикайте лише на особистому ПК або телефоні.";

export const INSECURE_ADDRESS_HINT =
  "Запам’ятати пристрій можна лише за адресою з HTTPS. Тут діє звичайний сеанс до закриття браузера.";

export const SIGN_OUT_UNCONFIRMED =
  "Вихід на цьому пристрої виконано, але сервер ще не підтвердив відкликання. Автоматичний вхід вимкнено, доки сервер не підтвердить.";

/** Why the browser was not remembered although the operator asked for it. Never technical detail. */
export function deviceTrustNoticeText(notice: DeviceTrustNotice): string {
  switch (notice) {
    case "storage_blocked":
      return "Браузер не зберіг позначку довіреного пристрою, бо cookie заблоковано. Наступного разу знадобиться звичайний вхід.";
    case "insecure_origin":
      return "Запам’ятати пристрій можна лише за адресою з HTTPS. Зараз діє звичайний сеанс.";
    case "disabled":
      return "Запам’ятовування пристроїв на цьому сервері вимкнено. Зараз діє звичайний сеанс.";
    default:
      return "Не вдалося запам’ятати цей пристрій. Зараз діє звичайний сеанс.";
  }
}
