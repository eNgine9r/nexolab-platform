/** #1994: energy meters linked to a cabinet (server endpoint /api/v1/equipment/{id}/energy-meters). */
export type CabinetEnergyMeter = {
  id: string;
  equipmentId: string;
  nodeId: string;
  meterEquipmentId: string;
  label: string;
  boundAt: string;
};

export type CabinetEnergyMeterInput = { nodeId: string; meterEquipmentId: string; label: string };

/** The server does not offer energy-meter links yet (older backend): the feature stays hidden. */
export class EnergyMeterLinksUnsupportedError extends Error {
  constructor() {
    super("Прив’язка електролічильників недоступна на цьому сервері.");
  }
}

export interface EnergyMeterBindingRepository {
  list(equipmentId: string, signal?: AbortSignal): Promise<CabinetEnergyMeter[]>;
  bind(equipmentId: string, input: CabinetEnergyMeterInput): Promise<CabinetEnergyMeter>;
  unbind(equipmentId: string, bindingId: string): Promise<void>;
}

export function energyMeterBindingErrorMessage(status: number): string {
  if (status === 401 || status === 403) return "Недостатньо прав, щоб змінити електролічильник вітрини.";
  if (status === 404) return "Вітрину або прив’язку не знайдено. Оновіть сторінку.";
  if (status === 409) return "Лічильник уже прив’язаний до іншої вітрини або вітрина на іншому вузлі.";
  if (status === 422) return "Лічильник не надсилає даних на цьому вузлі. Перевірте підключення.";
  return "Не вдалося змінити електролічильник вітрини. Спробуйте ще раз.";
}

export class HttpEnergyMeterBindingRepository implements EnergyMeterBindingRepository {
  constructor(
    private readonly apiBaseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch.bind(globalThis),
  ) {}

  private url(equipmentId: string, bindingId?: string): string {
    const base = `${this.apiBaseUrl}/api/v1/equipment/${encodeURIComponent(equipmentId)}/energy-meters`;
    return bindingId ? `${base}/${encodeURIComponent(bindingId)}` : base;
  }

  async list(equipmentId: string, signal?: AbortSignal): Promise<CabinetEnergyMeter[]> {
    const response = await this.fetchImpl(this.url(equipmentId), {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "same-origin",
      signal,
    });
    // the list never answers 404 for a cabinet; a 404 means the route itself is missing
    if (response.status === 404 || response.status === 405) throw new EnergyMeterLinksUnsupportedError();
    if (!response.ok) throw new Error("Не вдалося отримати електролічильники вітрини.");
    const payload = (await response.json()) as { items?: unknown };
    if (!Array.isArray(payload.items)) throw new Error("Некоректна відповідь електролічильників вітрини.");
    return payload.items.map(parseMeter);
  }

  async bind(equipmentId: string, input: CabinetEnergyMeterInput): Promise<CabinetEnergyMeter> {
    const response = await this.fetchImpl(this.url(equipmentId), {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Audit-Reason": "Cabinet energy meter link from the cabinet page",
      },
      credentials: "same-origin",
      body: JSON.stringify({
        node_id: input.nodeId,
        meter_equipment_id: input.meterEquipmentId,
        label: input.label,
      }),
    });
    if (!response.ok) throw new Error(energyMeterBindingErrorMessage(response.status));
    return parseMeter(await response.json());
  }

  async unbind(equipmentId: string, bindingId: string): Promise<void> {
    const response = await this.fetchImpl(this.url(equipmentId, bindingId), {
      method: "DELETE",
      headers: { "X-Audit-Reason": "Cabinet energy meter unlinked from the cabinet page" },
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error(energyMeterBindingErrorMessage(response.status));
  }
}

function parseMeter(value: unknown): CabinetEnergyMeter {
  const item = (value ?? {}) as Record<string, unknown>;
  if (
    typeof item.id !== "string" ||
    typeof item.equipment_id !== "string" ||
    typeof item.node_id !== "string" ||
    typeof item.meter_equipment_id !== "string" ||
    typeof item.label !== "string" ||
    typeof item.bound_at !== "string"
  ) {
    throw new Error("Некоректний контракт електролічильника вітрини.");
  }
  return {
    id: item.id,
    equipmentId: item.equipment_id,
    nodeId: item.node_id,
    meterEquipmentId: item.meter_equipment_id,
    label: item.label,
    boundAt: item.bound_at,
  };
}
