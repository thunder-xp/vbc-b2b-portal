import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DashboardProductCarousel } from "../DashboardProductCarousel";

afterEach(() => vi.unstubAllGlobals());

describe("dashboard product pages", () => {
  it("loads overlapping ranked batches only at the boundary, without repeats or skips", async () => {
    const item = (id: string) => ({ id, content: <a href={"/" + id}>{id}</a> });
    const load = vi.fn()
      .mockResolvedValueOnce({ items: [item("a")], next: { row: "repeat", offset: 12 } })
      .mockResolvedValueOnce({ items: [item("b"), item("a"), item("c")], next: null });
    render(<DashboardProductCarousel action={null} heading="Produse" locale="ro"
      items={[item("a")]} next={{ row: "repeat", offset: 0 }} loadPageAction={load} />);
    expect(load).not.toHaveBeenCalled();
    const next = screen.getByRole("button", { name: "Pagina următoare de produse" });
    fireEvent.click(next);
    expect(await screen.findByText("b")).toBeVisible();
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    expect(screen.getByText("c")).toBeVisible();
    expect(next).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Pagina anterioară de produse" }));
    expect(screen.getByText("b")).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("blocks repeated presses while pending and retries the same cursor after failure", async () => {
    let fail!: (error: Error) => void;
    const load = vi.fn().mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValueOnce({ items: [{ id: "two", content: "second" }], next: null });
    const cursor = { row: "repeat", offset: 1 };
    render(<DashboardProductCarousel action={null} heading="Товары" locale="ru" next={cursor}
      items={[{ id: "one", content: "first" }]} loadPageAction={load} />);
    const next = screen.getByRole("button", { name: "Следующая страница товаров" });
    fireEvent.click(next);
    expect(next).toBeDisabled();
    fireEvent.click(next);
    expect(load).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error("offline")));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByText("first")).toBeVisible();
    fireEvent.click(next);
    expect(await screen.findByText("second")).toBeVisible();
    expect(load.mock.calls).toEqual([[cursor], [cursor]]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("fits two mobile products and falls back when the available width is too small", () => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    const { container } = render(<DashboardProductCarousel action={null} heading="Produse" locale="ro" next={null}
      items={["a", "b", "c"].map(id => ({ id, content: <a href={"/" + id}>{id}</a> }))} />);
    const row = container.querySelector<HTMLElement>("[data-product-carousel]")!;
    row.style.setProperty("--mobile-card-width", "142px");
    row.style.columnGap = "8px";
    for (const [width, count] of [[270, 1], [302, 2], [390, 2], [520, 2]]) {
      Object.defineProperty(row, "clientWidth", { configurable: true, value: width });
      act(resize);
      expect(screen.getAllByRole("link")).toHaveLength(count);
    }
    fireEvent.click(screen.getByRole("button", { name: "Pagina următoare de produse" }));
    expect(screen.getByRole("link")).toHaveTextContent("c");
  });

  it.each([1, 2, 3, 4, 5])("advances by %i whole cards and preserves the active item on resize", (count) => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
    const { container } = render(
      <DashboardProductCarousel action={null} heading="Товары" locale="ru" next={null} loadPageAction={vi.fn()}
        items={Array.from({ length: 11 }, (_, index) => ({ id: String(index), content: <a href={"/" + index}>{index}</a> }))} />,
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
