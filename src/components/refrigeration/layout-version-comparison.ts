import type { StagedSensorConfiguration } from "@/features/refrigeration/sensor-configuration";

/**
 * #2173: what differs between the operator's unsaved scheme and the version saved on the server, sensor by
 * sensor. Used only to explain a version conflict; it never changes either configuration.
 */
export type LayoutVersionDifference =
  | { kind: "only_current"; sensorId: string; currentLabel: string }
  | { kind: "only_mine"; sensorId: string; mineLabel: string }
  | {
      kind: "changed";
      sensorId: string;
      currentLabel: string;
      mineLabel: string;
      labelDiffers: boolean;
      positionDiffers: boolean;
      slotDiffers: boolean;
    };

type ComparedSensor = Pick<
  StagedSensorConfiguration,
  "id" | "label" | "slotKey" | "side" | "shelf" | "position" | "x" | "y"
>;

/** A marker moved by less than this share of the photo is the same place for an operator. */
const SAME_PLACE_TOLERANCE = 0.001;

export function compareLayoutVersions(
  mine: readonly ComparedSensor[],
  current: readonly ComparedSensor[],
): LayoutVersionDifference[] {
  const mineById = new Map(mine.map((sensor) => [sensor.id, sensor]));
  const differences: LayoutVersionDifference[] = [];

  for (const saved of current) {
    const own = mineById.get(saved.id);
    if (!own) {
      differences.push({ kind: "only_current", sensorId: saved.id, currentLabel: saved.label });
      continue;
    }
    const labelDiffers = own.label.trim() !== saved.label.trim();
    const positionDiffers =
      Math.abs(own.x - saved.x) >= SAME_PLACE_TOLERANCE || Math.abs(own.y - saved.y) >= SAME_PLACE_TOLERANCE;
    const slotDiffers =
      own.slotKey !== saved.slotKey ||
      own.side !== saved.side ||
      own.shelf !== saved.shelf ||
      own.position !== saved.position;
    if (labelDiffers || positionDiffers || slotDiffers) {
      differences.push({
        kind: "changed",
        sensorId: saved.id,
        currentLabel: saved.label,
        mineLabel: own.label,
        labelDiffers,
        positionDiffers,
        slotDiffers,
      });
    }
  }

  const currentIds = new Set(current.map((sensor) => sensor.id));
  for (const own of mine) {
    if (!currentIds.has(own.id)) {
      differences.push({ kind: "only_mine", sensorId: own.id, mineLabel: own.label });
    }
  }
  return differences;
}

export function layoutVersionDifferenceText(difference: LayoutVersionDifference): string {
  if (difference.kind === "only_current") {
    return `«${displayLabel(difference.currentLabel, difference.sensorId)}» є лише в актуальній версії`;
  }
  if (difference.kind === "only_mine") {
    return `«${displayLabel(difference.mineLabel, difference.sensorId)}» є лише у ваших змінах`;
  }
  const parts: string[] = [];
  if (difference.labelDiffers) {
    parts.push(`у вас підпис «${displayLabel(difference.mineLabel, difference.sensorId)}»`);
  }
  if (difference.positionDiffers) parts.push("у вас інше місце на фото");
  if (difference.slotDiffers) parts.push("у вас інша сторона чи полиця");
  return `«${displayLabel(difference.currentLabel, difference.sensorId)}»: ${parts.join(", ")}`;
}

function displayLabel(label: string, sensorId: string): string {
  return label.trim() || sensorId;
}
