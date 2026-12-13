import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DashboardProductCarousel } from "../DashboardProductCarousel";

afterEach(() => vi.unstubAllGlobals());

describe("dashboard product pages", () => {
  it.each([1, 2, 3, 4, 5])("advances by %i whole cards and preserves the active item on resize", (count) => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    const { container } = render(
      <DashboardProductCarousel heading="Товары" locale="ru">
        {Array.from({ length: 11 }, (_, index) => <a href={"/" + index} key={index}>{index}</a>)}
      </DashboardProductCarousel>,
    );
    const row = container.querySelector("[data-product-carousel]")!;
    const size = (columns: number) => {
      Object.defineProperty(row, "clientWidth", { configurable: true, value: 240 * columns });
      act(resize);
    };
    const visible = () => screen.getAllByRole("link").map((link) => Number(link.textContent));
    size(count);
    const prev = screen.getByRole("button", { name: "Предыдущая страница товаров" });
    const next = screen.getByRole("button", { name: "Следующая страница товаров" });
    expect(prev).toBeDisabled();
    expect(visible()).toHaveLength(count);
    fireEvent.click(next);
    expect(visible()[0]).toBe(count);
    size(1);
    expect(visible()).toEqual([count]);
    size(count);
    fireEvent.click(prev);
    const seen = visible();
    for (let i = 1; i < Math.ceil(11 / count); i++) {
      fireEvent.click(next);
      seen.push(...visible());
    }
    expect(seen).toEqual(Array.from({ length: 11 }, (_, index) => index));
    expect(next).toBeDisabled();
  });
});
