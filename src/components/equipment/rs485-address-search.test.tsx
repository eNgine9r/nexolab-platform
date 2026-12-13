import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  AddressSearchResult,
  CommissioningRepository,
} from "@/features/equipment/commissioning-repository";
import { Rs485AddressSearch } from "./rs485-address-search";

const connection = {
  nodeId: "edge-01",
  busId: "commissioning-1234567890abcdef",
  stableTransportIdentifier: "/dev/serial/by-id/usb-test",
};
const empty: AddressSearchResult = {
  state: "completed",
  candidates: [],
  exceptionAddresses: [],
  errorCode: null,
};

describe("RS-485 address search", () => {
  it("retries a corrupt reply, continues scanning and reports incomplete evidence separately", async () => {
    const searchAddress = vi
      .fn()
      .mockImplementation(async ({ unitId }) =>
        unitId === 1
          ? { ...empty, state: "failed", errorCode: "malformed_response" }
          : { ...empty, candidates: unitId === 2 ? [2] : [] },
      );
    render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={vi.fn()}
        onRunningChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await screen.findByText(/Пошук завершено з помилками/);
    expect(searchAddress).toHaveBeenCalledTimes(248);
    expect(screen.getByRole("alert")).toHaveTextContent("повторної перевірки: 1");
    expect(screen.getByRole("button", { name: "Вибрати адресу 2" })).toBeEnabled();
  });

  it("counts unique responding addresses across profiles and includes unrecognized exception replies", async () => {
    const searchAddress = vi.fn().mockImplementation(async ({ unitId }) => ({
      ...empty,
      candidates: unitId === 3 ? [3] : [],
      exceptionAddresses: unitId === 5 ? [5] : [],
    }));
    render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={vi.fn()}
        onRunningChange={vi.fn()}
        profiles={[
          { id: "dixell-xjp60d", version: "dixell-xjp60d-fc03-v1", displayName: "Dixell XJP60D" },
          { id: "f-and-f-le01mp", version: "f-and-f-le01mp-fc03-v2", displayName: "F&F LE-01MP" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await screen.findByText(/Пошук завершено/);
    expect(searchAddress).toHaveBeenCalledTimes(494);
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 2");
    expect(screen.getByText(/модель не визначена/)).toBeInTheDocument();
    expect(screen.getByText(/Точну модель ще не підтверджено/)).toHaveTextContent(
      "Dixell XJP60D, F&F LE-01MP",
    );
  });

  it("searches every address and counts all responders without selecting automatically", async () => {
    const searchAddress = vi.fn().mockImplementation(async ({ unitId }) => ({
      ...empty,
      candidates: [3, 7].includes(unitId) ? [unitId] : [],
    }));
    const onSelect = vi.fn();
    render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={onSelect}
        onRunningChange={vi.fn()}
      />,
    );
    expect(searchAddress).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await screen.findByText(/Пошук завершено/);
    expect(searchAddress).toHaveBeenCalledTimes(247);
    expect(searchAddress.mock.calls.map(([input]) => input.unitId)).toEqual(
      Array.from({ length: 247 }, (_, i) => i + 1),
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 2");
    fireEvent.click(screen.getByRole("button", { name: "Вибрати адресу 3" }));
    expect(onSelect).toHaveBeenCalledWith(3, "dixell-xjp60d");
  });

  it("#2195 announces the progress in steps of 25 addresses while the counter on the screen moves with each", async () => {
    let release!: (value: AddressSearchResult) => void;
    // the first 29 addresses answer at once; the 30th is still being read
    const searchAddress = vi.fn().mockImplementation(({ unitId }: { unitId: number }) =>
      unitId < 30
        ? Promise.resolve(empty)
        : new Promise<AddressSearchResult>((done) => {
            release = done;
          }),
    );
    render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={vi.fn()}
        onRunningChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await waitFor(() => expect(screen.getByTestId("address-search-progress")).toHaveTextContent("29/247"));
    // the screen shows every address but hides it from assistive technology; the announced text stands at 25
    expect(screen.getByTestId("address-search-progress")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("address-search-announced-progress")).toHaveTextContent(
      "Перевірено адрес: 25/247.",
    );
    expect(screen.getByRole("status")).toContainElement(
      screen.getByTestId("address-search-announced-progress"),
    );

    // after the search is stopped the exact number is announced
    fireEvent.click(screen.getByRole("button", { name: "Зупинити пошук" }));
    await act(async () => release(empty));
    expect(await screen.findByText(/Пошук зупинено/)).toBeInTheDocument();
    expect(screen.getByTestId("address-search-announced-progress")).toHaveTextContent(
      "Перевірено адрес: 29/247.",
    );
  });

  it("stops future reads and ignores an in-flight late response after cancellation", async () => {
    let resolve!: (value: AddressSearchResult) => void;
    const searchAddress = vi
      .fn()
      .mockResolvedValueOnce({ ...empty, candidates: [1] })
      .mockImplementationOnce(
        () =>
          new Promise<AddressSearchResult>((done) => {
            resolve = done;
          }),
      );
    render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={vi.fn()}
        onRunningChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await waitFor(() => expect(searchAddress).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Зупинити пошук" }));
    await act(async () => resolve({ ...empty, candidates: [2] }));
    expect(await screen.findByText(/Пошук зупинено/)).toBeInTheDocument();
    expect(searchAddress).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Вибрати адресу 2" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Вибрати адресу 1" })).toBeEnabled();
  });

  it("aborts and clears old evidence when the adapter context changes", async () => {
    let resolve!: (value: AddressSearchResult) => void;
    const searchAddress = vi.fn().mockImplementation(
      () =>
        new Promise<AddressSearchResult>((done) => {
          resolve = done;
        }),
    );
    const repository = { searchAddress } as unknown as CommissioningRepository;
    const props = { repository, disabled: false, onSelect: vi.fn(), onRunningChange: vi.fn() };
    const { rerender } = render(<Rs485AddressSearch {...props} connection={connection} />);
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    const signal = searchAddress.mock.calls[0][1] as AbortSignal;
    rerender(
      <Rs485AddressSearch
        {...props}
        connection={{ ...connection, busId: "commissioning-0000000000000000" }}
      />,
    );
    expect(signal.aborted).toBe(true);
    await act(async () => resolve({ ...empty, candidates: [1] }));
    expect(screen.queryByRole("button", { name: "Вибрати адресу 1" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 0");
  });

  it("#2210 checks one known address alone and says in words what answered", async () => {
    const searchAddress = vi.fn().mockImplementation(async ({ unitId }) => ({
      ...empty,
      candidates: unitId === 7 ? [unitId] : [],
    }));
    const onSelect = vi.fn();
    const view = render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={onSelect}
        onRunningChange={vi.fn()}
        knownAddress={7}
      />,
    );
    // the whole search is still offered next to it
    expect(screen.getByRole("button", { name: "Знайти прилади" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Перевірити адресу 7" }));
    await screen.findByText(/За адресою 7 прилад відповів/);
    // one address was read, by the same request as the whole search uses
    expect(searchAddress.mock.calls.map(([input]) => input.unitId)).toEqual([7]);
    expect(screen.getByTestId("address-search-progress")).toHaveTextContent("Перевірено адрес: 1/1.");
    expect(screen.getByTestId("address-search-announced-progress")).toHaveTextContent(
      "Перевірено адрес: 1/1.",
    );
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Вибрати адресу 7" }));
    expect(onSelect).toHaveBeenCalledWith(7, "dixell-xjp60d");

    // another address: nobody answers there
    view.rerender(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={onSelect}
        onRunningChange={vi.fn()}
        knownAddress={9}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Перевірити адресу 9" }));
    await screen.findByText(/За адресою 9 ніхто не відповів/);
    expect(searchAddress.mock.calls.map(([input]) => input.unitId)).toEqual([7, 9]);
    expect(screen.queryByRole("button", { name: /Вибрати адресу/ })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 0");
  });

  it("#2210 reports a link failure of the one address and offers no check without a usable address", async () => {
    const searchAddress = vi.fn().mockResolvedValue({ ...empty, state: "failed", errorCode: "read_failed" });
    const view = render(
      <Rs485AddressSearch
        repository={{ searchAddress } as unknown as CommissioningRepository}
        connection={connection}
        disabled={false}
        onSelect={vi.fn()}
        onRunningChange={vi.fn()}
        knownAddress={12}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Перевірити адресу 12" }));
    await screen.findByText(/Адресу 12 не вдалося перевірити через помилку зв’язку/);
    // the read is repeated once, as in the whole search
    expect(searchAddress).toHaveBeenCalledTimes(2);

    for (const unusable of [null, 0, 248, 7.5]) {
      view.rerender(
        <Rs485AddressSearch
          repository={{ searchAddress } as unknown as CommissioningRepository}
          connection={connection}
          disabled={false}
          onSelect={vi.fn()}
          onRunningChange={vi.fn()}
          knownAddress={unusable}
        />,
      );
      expect(screen.queryByRole("button", { name: /Перевірити адресу/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Знайти прилади" })).toBeInTheDocument();
    }
  });
});
