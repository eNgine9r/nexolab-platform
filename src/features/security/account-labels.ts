import type { SecurityMembership, SecurityRole } from "./security-session";

export const roleLabels: Record<SecurityRole, string> = {
  administrator: "Адміністратор",
  laboratory_manager: "Керівник лабораторії",
  engineer: "Інженер",
  laboratory_technician: "Технік-лаборант",
  operator: "Оператор",
  viewer: "Спостерігач",
  auditor: "Аудитор",
};

// The seeded English label is not a lab name. Keep a choice when switching is possible.
export function organizationLabel(membership: SecurityMembership, memberships: SecurityMembership[]) {
  if (!/^default\s+organization$/i.test(membership.organizationName.trim())) {
    return membership.organizationName;
  }
  if (memberships.length < 2) return null;
  return memberships.some(
    (other) =>
      other.organizationId !== membership.organizationId &&
      /^(default\s+organization|основна організація)$/i.test(other.organizationName.trim()),
  )
    ? `Основна організація (${membership.organizationSlug})`
    : "Основна організація";
}
