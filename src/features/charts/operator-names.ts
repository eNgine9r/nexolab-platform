/**
 * Operator-facing names for equipment and series (#1852).
 *
 * The registry name comes first, then the commissioned name, then the technical ID. The technical ID is always
 * kept for details and tooltips; identities, history binding and telemetry sources never change.
 */
export type OperatorName = {
  label: string;
  technicalId: string;
  isTechnical: boolean;
};

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function operatorName(source: {
  registryName?: string | null;
  commissionedName?: string | null;
  technicalId: string;
}): OperatorName {
  const label = clean(source.registryName) ?? clean(source.commissionedName);
  return label
    ? { label, technicalId: source.technicalId, isTechnical: label === source.technicalId }
    : { label: source.technicalId, technicalId: source.technicalId, isTechnical: true };
}

/**
 * Equipment names from commissioned channels: one name per equipment ID. When the channels of one equipment ID
 * disagree, no name is invented and the technical ID stays.
 */
export function commissionedEquipmentNames(
  channels: readonly { equipmentId: string; controllerLabel: string }[],
): Record<string, string> {
  const names = new Map<string, string | null>();
  for (const channel of channels) {
    const label = clean(channel.controllerLabel);
    if (!label) continue;
    const previous = names.get(channel.equipmentId);
    names.set(channel.equipmentId, previous === undefined || previous === label ? label : null);
  }
  return Object.fromEntries([...names].filter((entry): entry is [string, string] => entry[1] !== null));
}

export function technicalDetail(name: OperatorName, kind: "equipment" | "channel"): string {
  return `${kind === "equipment" ? "Технічний ID обладнання" : "Технічний канал"}: ${name.technicalId}`;
}
