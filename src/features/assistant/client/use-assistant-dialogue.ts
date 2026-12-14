"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createRuntimeCredentialProvider } from "@/features/security/auth-runtime";
import type { SecurityCredentialProvider } from "@/features/security/security-session";
import { resolvePublicApiBaseUrl } from "@/lib/runtime/public-endpoints";

import { contextChips, contextKey, type PageContext } from "../context/page-context";
import { EXPLAIN_CLIENT_TIMEOUT_MS } from "../orchestration/explain-contract";
import type { AssistantRuntimeStatus } from "../runtime/runtime-status";
import type { ToolRunner } from "../fast-mode/fast-answer";
import {
  emptyConversation,
  restoreConversation,
  type ConversationState,
} from "../orchestration/conversation";
import { answerQuestion, type AssistantReply } from "../orchestration/orchestrate";
import { AssistantToolError, type AssistantCredentials } from "../tools/read-only-fetch";
import { runAssistantTool, type ToolContext } from "../tools/engineering-tools";

import {
  equipmentNamedByCode,
  failureMessage,
  MAX_QUESTION_LENGTH,
  nextRememberedCabinet,
  parserEquipmentFor,
  type RememberedCabinet,
} from "./assistant-dialogue";
import { createRuntimeExplainer, readAssistantRuntime } from "./runtime-client";

/**
 * #2284 (AI-07): one dialogue of the «AI Асистент» page. Every question goes through the AI-05 orchestrator with the
 * signed-in user's own credentials; the API checks permissions on every read. No model is configured, so answers are
 * Fast Mode templates or tool facts. The dialogue lives in this tab only and is never stored.
 */

export type AssistantEquipment = { id: string; name: string; code: string | null };

export type DialogueEntry = {
  id: number;
  question: string;
  reply: AssistantReply | null;
  error: string | null;
  pending: boolean;
  /** #2441: the page context the question was asked in (identity and chips), when it was asked from a page. */
  context?: { key: string; chips: string[] };
};

/** Builds the tool runner of one request; replaced in tests. */
export type ToolRunnerFactory = (context: ToolContext) => ToolRunner;

export const defaultToolRunnerFactory: ToolRunnerFactory = (context) => (name, params) =>
  runAssistantTool(name, context, params);

/** The configured credential provider (local auth on the site): it refreshes an expired local token. */
export type CredentialProviderFactory = (
  apiBaseUrl: string,
  organizationId: string | null,
) => SecurityCredentialProvider;

/**
 * #2284 review: the credentials of one request, read fresh from the runtime provider, so a page left open past the
 * access token's lifetime keeps working while the session is valid.
 */
async function toolContext(
  signal: AbortSignal,
  organizationId: string | null,
  credentialProvider: CredentialProviderFactory,
): Promise<ToolContext | null> {
  const apiBaseUrl = resolvePublicApiBaseUrl();
  if (!apiBaseUrl) return null;
  const snapshot = await credentialProvider(apiBaseUrl, organizationId)();
  const credentials: AssistantCredentials = {
    authorization: snapshot.accessToken ? `Bearer ${snapshot.accessToken}` : null,
    organizationId: snapshot.organizationId ?? organizationId,
  };
  return { apiBaseUrl, credentials, signal };
}

/** #2442: the user's own credentials for the same-origin assistant routes (the session the tools use). */
async function runtimeHeaders(
  signal: AbortSignal,
  organizationId: string | null,
  credentialProvider: CredentialProviderFactory,
): Promise<Record<string, string>> {
  const context = await toolContext(signal, organizationId, credentialProvider);
  const headers: Record<string, string> = {};
  if (context?.credentials.authorization) headers.Authorization = context.credentials.authorization;
  if (context?.credentials.organizationId) headers["X-Organization-ID"] = context.credentials.organizationId;
  return headers;
}

/**
 * The dialogue of one user and organization: the page mounts it with a key per user and organization, so a change of
 * either starts a new dialogue and a new equipment list.
 */
export function useAssistantDialogue(options: {
  organizationId: string | null;
  initialEquipmentId?: string | null;
  createRunner?: ToolRunnerFactory;
  credentialProvider?: CredentialProviderFactory;
  /** #2441: the page panel reads nothing until the first question; the equipment list is read then. */
  lazyEquipment?: boolean;
  /** #2453 review: the operator's display time zone; calendar words («сьогодні», «вчора») are read in it. */
  timeZone?: string;
  /**
   * #2442: the same-origin fetch for the local model's status and explanations; tests replace it. The full page reads
   * the status when it opens; the page panel only with its first question.
   */
  runtimeFetch?: typeof fetch;
  readRuntimeOnOpen?: boolean;
}) {
  const createRunner = options.createRunner ?? defaultToolRunnerFactory;
  const credentialProvider = options.credentialProvider ?? createRuntimeCredentialProvider;
  const organizationId = options.organizationId;
  const [entries, setEntries] = useState<DialogueEntry[]>([]);
  const [loaded, setLoaded] = useState<{ state: "ready" | "error"; items: AssistantEquipment[] } | null>(
    null,
  );
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(
    options.initialEquipmentId ?? null,
  );
  const conversation = useRef<ConversationState>(emptyConversation());
  // the cabinet a question of this dialogue named by its code; its follow-ups stay on it
  // tied to the conversation turn it answered: it expires with that turn
  const namedByCode = useRef<RememberedCabinet | null>(null);
  const active = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  // #2441: the cabinet of the page the previous question was asked on; another one starts a new conversation
  const lastPageEquipment = useRef<string | null | undefined>(undefined);
  // #2453 review: bumped when the context is forgotten; an answer asked before that never writes its turn back
  const contextGeneration = useRef(0);
  const lazyEquipment = options.lazyEquipment === true;
  const displayTimeZone = options.timeZone ?? "Europe/Kyiv";
  const runtimeFetch = options.runtimeFetch;
  // #2442: the truthful state of the local model; «ready» only for an accepted model that may run now
  const [runtimeStatus, setRuntimeStatus] = useState<AssistantRuntimeStatus | null>(null);
  const runtimeCheckedAt = useRef(0);
  const fetchRuntime = useCallback(
    (signal: AbortSignal): Promise<AssistantRuntimeStatus> =>
      readAssistantRuntime(
        () => runtimeHeaders(signal, organizationId, credentialProvider),
        signal,
        runtimeFetch ?? globalThis.fetch.bind(globalThis),
      ),
    [credentialProvider, organizationId, runtimeFetch],
  );
  const readRuntimeOnOpen = options.readRuntimeOnOpen === true;
  useEffect(() => {
    if (!readRuntimeOnOpen) return;
    const controller = new AbortController();
    fetchRuntime(controller.signal).then((status) => {
      if (controller.signal.aborted) return;
      runtimeCheckedAt.current = Date.now();
      setRuntimeStatus(status);
    });
    return () => controller.abort();
  }, [fetchRuntime, readRuntimeOnOpen]);

  useEffect(() => {
    if (lazyEquipment) return;
    const controller = new AbortController();
    // the API address is resolved in the browser; without it there is nothing to read
    toolContext(controller.signal, organizationId, credentialProvider)
      .then((context) =>
        context
          ? createRunner(context)("list_equipment", {})
          : Promise.reject(new AssistantToolError("unavailable", "The API address is not configured")),
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        const items = ((result as { items?: AssistantEquipment[] }).items ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          code: item.code ?? null,
        }));
        setLoaded({ state: "ready", items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ state: "error", items: [] });
      });
    return () => controller.abort();
  }, [createRunner, credentialProvider, lazyEquipment, organizationId]);

  const equipment = useMemo(() => loaded?.items ?? [], [loaded]);
  const equipmentState: "loading" | "ready" | "error" = loaded?.state ?? "loading";

  // a cabinet the user cannot see (or that no longer exists) is not selected
  const selected = useMemo(
    () => equipment.find((item) => item.id === selectedEquipmentId) ?? null,
    [equipment, selectedEquipmentId],
  );

  // #2284 review: «Зупинити» frees the dialogue at once, even if a read is slow to stop; a late result is ignored
  const stop = useCallback(() => {
    const controller = active.current;
    if (!controller) return;
    controller.abort();
    active.current = null;
    setEntries((current) =>
      current.map((entry) =>
        entry.pending ? { ...entry, pending: false, error: failureMessage(undefined, true) } : entry,
      ),
    );
  }, []);

  const newDialogue = useCallback(() => {
    active.current?.abort();
    active.current = null;
    conversation.current = emptyConversation();
    namedByCode.current = null;
    setEntries([]);
  }, []);

  // #2453 review: the next question starts without the previous turns (their cabinet, sensor and period), while the
  // answers already shown stay on screen — used when the operator stops using the page's context
  const forgetContext = useCallback(() => {
    contextGeneration.current += 1;
    conversation.current = emptyConversation();
    namedByCode.current = null;
    lastPageEquipment.current = undefined;
  }, []);

  // #2284 review: a follow-up never carries the previous cabinet (or its sensor) over to a newly selected one; a request
  // still reading about the previous cabinet is stopped, so its late answer cannot restore that cabinet's context
  const selectEquipment = useCallback(
    (id: string | null) => {
      stop();
      conversation.current = emptyConversation();
      namedByCode.current = null;
      setSelectedEquipmentId(id);
    },
    [stop],
  );

  const ask = useCallback(
    async (rawQuestion: string, pageContext: PageContext | null = null) => {
      const question = rawQuestion.trim().slice(0, MAX_QUESTION_LENGTH);
      if (!question || active.current) return;
      const controller = new AbortController();
      active.current = controller;
      const generation = contextGeneration.current;
      const id = nextId.current++;
      const asked = pageContext
        ? { key: contextKey(pageContext), chips: contextChips(pageContext) }
        : undefined;
      setEntries((current) => [
        ...current,
        { id, question, reply: null, error: null, pending: true, ...(asked ? { context: asked } : {}) },
      ]);
      const settle = (patch: Partial<DialogueEntry>) =>
        setEntries((current) =>
          current.map((entry) => (entry.id === id ? { ...entry, ...patch, pending: false } : entry)),
        );
      // #2441: the page panel reads the equipment list with the first question, never before
      let known = equipment;
      if (lazyEquipment && loaded === null) {
        try {
          const listContext = await toolContext(controller.signal, organizationId, credentialProvider);
          const result = listContext ? await createRunner(listContext)("list_equipment", {}) : null;
          known = ((result as { items?: AssistantEquipment[] } | null)?.items ?? []).map((item) => ({
            id: item.id,
            name: item.name,
            code: item.code ?? null,
          }));
          if (!controller.signal.aborted) setLoaded({ state: "ready", items: known });
        } catch {
          // without the list the question is still asked: the tools look the cabinet up themselves
          known = [];
        }
      }
      // #2453 review: «Зупинити» or «Новий діалог» during the lookup settled this question already; it never touches the
      // conversation or the remembered cabinet a replacement question may be using
      if (controller.signal.aborted) return;
      // #2441: a question asked on another cabinet's page never continues the previous cabinet's conversation
      if (pageContext) {
        if (
          lastPageEquipment.current !== undefined &&
          lastPageEquipment.current !== pageContext.equipmentId
        ) {
          conversation.current = emptyConversation();
          namedByCode.current = null;
        }
        lastPageEquipment.current = pageContext.equipmentId;
      }
      const pageEquipment = pageContext?.equipmentId
        ? (known.find((item) => item.id === pageContext.equipmentId) ?? null)
        : null;
      const current = pageEquipment ?? (pageContext ? null : selected);
      // a code in the question identifies its cabinet; otherwise the cabinet a previous question named by code, then the
      // selected one, settles several items with the same name
      const explicit = equipmentNamedByCode(question, known);
      // #2284 review: the remembered cabinet counts only while its turn is still in the valid, unexpired context
      const remembered = namedByCode.current;
      const liveTurns = restoreConversation(conversation.current, new Date()).turns;
      const rememberedId =
        remembered && liveTurns.some((turn) => turn.at === remembered.at) ? remembered.id : null;
      if (!rememberedId) namedByCode.current = null;
      const preferredId = explicit ?? rememberedId ?? current?.id ?? null;
      try {
        const context = await toolContext(controller.signal, organizationId, credentialProvider);
        if (!context) throw new AssistantToolError("unavailable", "The API address is not configured");
        // #2442: a model explains the checked facts only when its status says it may (read at most once a minute)
        let status = runtimeStatus;
        if (!status || Date.now() - runtimeCheckedAt.current >= 60_000) {
          status = await fetchRuntime(controller.signal);
          if (!controller.signal.aborted) {
            runtimeCheckedAt.current = Date.now();
            setRuntimeStatus(status);
          }
        }
        // #2455 review: «Зупинити» and «Новий діалог» end the explain request too, never only the wait for it
        const explainer =
          status.state === "ready"
            ? createRuntimeExplainer(
                () => runtimeHeaders(controller.signal, organizationId, credentialProvider),
                runtimeFetch ?? globalThis.fetch.bind(globalThis),
                controller.signal,
              )
            : null;
        const reply = await answerQuestion(
          question,
          // #2455 review: long enough for a cold start and a full generation
          { run: createRunner(context), explainer, explainTimeoutMs: EXPLAIN_CLIENT_TIMEOUT_MS },
          {
            equipment: parserEquipmentFor(question, known),
            currentEquipment: current?.name ?? null,
            // #2284 review: names are not unique; the cabinet is read by its id
            currentEquipmentId: preferredId,
            timeZone: pageContext?.range?.timeZone ?? displayTimeZone,
            // #2441: a question that names no period is about the period the page shows
            ...(pageContext?.range ? { pageRange: pageContext.range } : {}),
            conversation: conversation.current,
          },
        );
        // stopped or replaced: «Зупинити» or «Новий діалог» already settled this entry
        if (controller.signal.aborted) return;
        // #2453 review: the operator turned the page context off or on while this question was read; its answer is
        // shown (labelled with the context it was asked in) but never becomes the next question's context
        if (generation !== contextGeneration.current) {
          settle({ reply });
          return;
        }
        // #2284 review: the cabinet named by code is kept only when its question moved the conversation; an unanswered
        // question leaves the previous question, and its cabinet, in place
        const moved =
          JSON.stringify(reply.conversation.turns.at(-1) ?? null) !==
          JSON.stringify(conversation.current.turns.at(-1) ?? null);
        conversation.current = reply.conversation;
        namedByCode.current = nextRememberedCabinet(namedByCode.current, {
          explicitId: explicit,
          rememberedId,
          moved,
          turn: reply.conversation.turns.at(-1),
        });
        settle({ reply });
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = error instanceof AssistantToolError ? error.code : undefined;
        settle({ error: failureMessage(code, false) });
      } finally {
        if (active.current === controller) active.current = null;
      }
    },
    [
      createRunner,
      credentialProvider,
      displayTimeZone,
      equipment,
      fetchRuntime,
      lazyEquipment,
      loaded,
      organizationId,
      runtimeFetch,
      runtimeStatus,
      selected,
    ],
  );

  return {
    entries,
    pending: entries.some((entry) => entry.pending),
    equipment,
    equipmentState,
    selectedEquipment: selected,
    selectEquipment,
    ask,
    stop,
    newDialogue,
    forgetContext,
    /** #2442: the local model's state as last read; null until it is read. */
    runtimeStatus,
  };
}
