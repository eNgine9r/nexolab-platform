/**
 * #2447 review: shared by the period parser and the value-condition reader, so that a clock hour («from 10 today»,
 * «сьогодні з 8 до 10», «8 вечора») the period reads is never also taken for a temperature value.
 *
 * #2279 review: an hour without minutes and with a meridiem («8 AM», «10 p.m.», «8 вечора») is the clock time on the
 * hour; it is never skipped in favour of the whole day. («дня» is left alone: «1 дня» is also «one day».)
 */
export function withHourOnlyClocks(original: string): string {
  // #2279 review: bare hours bounding a range on a named day («today from 8 to 10», «сьогодні з 8 до 10») are clock
  // times; with a value or duration unit after them they stay numbers («from 8 to 10 °C»)
  const namedDay =
    /(?<![\p{L}])(?:today|yesterday|сьогодн\p{L}*|вчора|учора)(?![\p{L}])|\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}/iu.test(
      original,
    );
  const text = namedDay
    ? original
        .replace(
          /(?<![\p{L}])(from|since|з|із|від)\s+(\d{1,2})\s+(to|until|till|до|по)\s+(\d{1,2})(?![\p{N}:.,]|\s*(?:°|℃|bar|бар|kpa|кпа|mpa|мпа|psi|%|k(?![\p{L}])|к(?![\p{L}])|degrees?|град|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])|hours?|hrs?|h(?![\p{L}])|год|годин|minutes?|mins?|хв|days?|доб|дн|тижн|weeks?|місяц|months?|тому|ago))/giu,
          "$1 $2:00 $3 $4:00",
        )
        // an end-only bare hour on a named day («until 8 today», «сьогодні до 8») is a clock time too
        .replace(
          /(?<![\p{L}])(until|till|before|up\s+to|до|по|раніше)\s+(\d{1,2})(?![\p{N}:.,]|\s*(?:°|℃|bar|бар|kpa|кпа|mpa|мпа|psi|%|k(?![\p{L}])|к(?![\p{L}])|degrees?|град|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])|hours?|hrs?|h(?![\p{L}])|год|годин|minutes?|mins?|хв|days?|доб|дн|тижн|weeks?|місяц|months?|тому|ago))/giu,
          "$1 $2:00",
        )
        // a single open-ended hour on a named day («since 8 today», «сьогодні з 8») is a clock time too
        .replace(
          /(?<![\p{L}])(since|from|after|з|із|від|після)\s+(\d{1,2})(?![\p{N}:.,]|\s*(?:°|℃|bar|бар|kpa|кпа|mpa|мпа|psi|%|k(?![\p{L}])|к(?![\p{L}])|degrees?|град|c(?![\p{L}\p{N}])|с(?![\p{L}\p{N}])|hours?|hrs?|h(?![\p{L}])|год|годин|minutes?|mins?|хв|days?|доб|дн|тижн|weeks?|місяц|months?|тому|ago)|\s+(?:to|until|till|до|по|and|і|й|та)\s)/giu,
          "$1 $2:00",
        )
    : original;
  return (
    text
      // #2279 review: named clock bounds («since midnight», «з полудня») are clock times too
      .replace(/(?<![\p{L}])(?:midnight|опівночі|півночі|північ)(?![\p{L}])/giu, "00:00")
      .replace(/(?<![\p{L}])(?:noon|midday|полудня|полудень|опівдні)(?![\p{L}])/giu, "12:00")
      .replace(/(?<![\p{N}:.,])(\d{1,2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![\p{L}])/giu, "$1:00 $2")
      .replace(/(?<![\p{N}:.,])(\d{1,2})\s+(ранку|вечора|ночі)(?![\p{L}])/giu, "$1:00 $2")
  );
}
