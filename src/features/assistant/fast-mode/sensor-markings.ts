/**
 * #2447 review: the sensor markings the period and target parser recognises — the inventory name («DIX-115-T01»), the
 * controller marking with its input («К.115 вхід 1», «K115/2») and the spaced form after a sensor word («sensor 115
 * 1») — shared with the value-condition reader, so a sensor's numbers are never also taken for a temperature value.
 */

export const SENSOR_INVENTORY_SOURCE = String.raw`DIX[-_\s]?\d{1,4}[-_\s]?T[-_\s]?\d{1,2}`;
export const SENSOR_MARKING_SOURCE = String.raw`[КK]\s*\.?\s*\d{1,4}(?:\s*[·•,\-–—/]\s*|\s+)(?:(?:вхід|вх\.?|input|in|канал|ch\.?)\s*)?(?:№\s*)?\d{1,2}`;
export const SENSOR_SPACED_SOURCE = String.raw`(?:датчик\p{L}*|sensor|сенсор\p{L}*)\s+(\d{2,4})\s+(\d{1,2})(?![\p{N}])`;

/** The text without the sensor markings above (each replaced by a space). */
export function withoutSensorMarkings(text: string): string {
  return text
    .replace(new RegExp(SENSOR_INVENTORY_SOURCE, "giu"), " ")
    .replace(new RegExp(SENSOR_MARKING_SOURCE, "giu"), " ")
    .replace(new RegExp(SENSOR_SPACED_SOURCE, "giu"), " ");
}
