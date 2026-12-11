import { act } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { expect, it, vi } from "vitest";
import { ChalkLeeQuestionBasketBindingContext, type ChalkLeeQuestionBasketBinding, useChalkLeeQuestionBasket, usePaperQuestionBasket } from "./questionBasket";

function Question({ id }: { id: string }) {
  const { basket, inBasket } = useChalkLeeQuestionBasket(id);
  return basket ? <button id={id} aria-pressed={inBasket} onClick={() => void basket.toggle(id)} /> : null;
}

const questions = <><Question id="first" /><Question id="second" /></>;
const reordered = <><Question id="second" /><Question id="first" /></>;
function Paper({ binding, swapped }: { binding: ChalkLeeQuestionBasketBinding | null; swapped: boolean }) {
  const basket = usePaperQuestionBasket(binding);
  return <ChalkLeeQuestionBasketBindingContext.Provider value={basket}>{swapped ? reordered : questions}</ChalkLeeQuestionBasketBindingContext.Provider>;
}

it("updates the marked questions and sends the next toggle to the current paper", () => {
  const { window, document } = parseHTML("<html><body><main></main></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.querySelector("main")!);
  const render = (binding: ChalkLeeQuestionBasketBinding | null, swapped = false) => act(() => root.render(<Paper binding={binding} swapped={swapped} />));
  const makeBinding = (selected: string) => ({
    has: (id: string) => id === selected, toggle: vi.fn(async (_id: string) => {}),
    hasKnowledge: () => false, toggleKnowledge: async () => {}
  });
  const first = makeBinding("first"), second = makeBinding("second"), reopened = makeBinding("second");
  try {
    render(first);
    expect(document.querySelector("#first")?.getAttribute("aria-pressed")).toBe("true");
    render(first, true);
    expect(document.querySelector("button")?.id).toBe("second");
    expect(document.querySelector("#second")?.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector("#first")?.getAttribute("aria-pressed")).toBe("true");
    render(second);
    expect(document.querySelector("#first")?.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector("#second")?.getAttribute("aria-pressed")).toBe("true");
    render(reopened);
    document.querySelector<HTMLElement>("#second")!.click();
    expect(reopened.toggle).toHaveBeenCalledWith("second");
    expect(second.toggle).not.toHaveBeenCalled();
    render(null);
    expect(document.querySelector("button")).toBeNull();
    render(first);
    expect(document.querySelector("#first")?.getAttribute("aria-pressed")).toBe("true");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
