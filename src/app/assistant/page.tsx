import { AssistantScreen } from "@/components/assistant/assistant-screen";

/** #2284 (AI-07): «AI Асистент». `?equipment=<id>` opens it with a cabinet selected («Запитати AI» on a cabinet). */
export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { equipment } = await searchParams;
  return (
    <AssistantScreen initialEquipmentId={typeof equipment === "string" && equipment ? equipment : null} />
  );
}
