"use client";

import { useState } from "react";
import { DoorProgramFields, useDoorDraft } from "@/components/sessions/door-program-panel";
import { DEFAULT_PROGRAM, isDoorTemplate, sameProgram, type DoorProgram } from "@/lib/sessions/door-program";

export function readTemplate(key: string): DoorProgram | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const value: unknown = JSON.parse(raw);
      if (isDoorTemplate(value)) return value;
    }
  } catch {
    // The shared terminal may prohibit browser storage. Server programs remain available.
  }
  return null;
}

export function DoorTemplate({
  storageKey,
  template,
  onSaved,
}: {
  storageKey: string;
  template: DoorProgram | null;
  onSaved: (program: DoorProgram) => void;
}) {
  const original = template ?? DEFAULT_PROGRAM;
  const [value, setValue] = useState(original);
  const [failed, setFailed] = useState(false);
  const dirty = !sameProgram(original, value);
  useDoorDraft(dirty);

  function save() {
    if (!isDoorTemplate(value)) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
      onSaved(value);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <section
      className="panel min-w-0 space-y-4 p-4 text-xs text-slate-300 sm:p-5"
      data-testid="door-template"
    >
      <div className="space-y-1.5">
        <h2 className="text-base font-semibold text-white">Мій шаблон</h2>
        <p className="leading-5">
          Шаблон доступний вашому обліковому запису в цій організації лише в цьому браузері. Щоб передати
          параметри на стенд, застосуйте шаблон до сесії та збережіть програму.
        </p>
      </div>
      <DoorProgramFields
        value={value}
        disabled={false}
        edit={(next) => {
          setFailed(false);
          setValue(next);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="primary-button"
          data-testid="door-save-template"
          disabled={!isDoorTemplate(value) || Boolean(template && !dirty)}
          onClick={save}
        >
          Зберегти шаблон
        </button>
        {dirty && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setValue(original);
              setFailed(false);
            }}
          >
            Скинути зміни
          </button>
        )}
        {failed ? (
          <p role="alert" className="text-amber-200">
            Браузер не зберіг шаблон. Параметри можна ввести безпосередньо в сесії.
          </p>
        ) : (
          <span role="status" className={dirty ? "text-amber-200" : "text-slate-400"}>
            {dirty
              ? "Є незбережені зміни"
              : template
                ? "Шаблон збережено в цьому браузері"
                : "Початкові параметри стенда"}
          </span>
        )}
      </div>
    </section>
  );
}
