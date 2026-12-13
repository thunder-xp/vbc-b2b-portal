import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppearanceSwitch } from "../AppearanceSwitch";

describe("partner appearance", () => {
  it("changes the theme on the current shell and persists only the scoped preference", () => {
    const {container} = render(
      <main data-partner-portal data-appearance="LIGHT">
        <AppearanceSwitch appearance={{key:"nt-appearance-test", choice:"LIGHT"}} ro={false}/>
      </main>
    );
    for (const [label,choice] of [["Ночь","DARK"],["Система","SYSTEM"],["День","LIGHT"]]) {
      const button = screen.getByRole("button",{name:label});
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed","true");
      expect(container.querySelector("main")).toHaveAttribute("data-appearance",choice);
      expect(document.cookie).toContain("nt-appearance-test="+choice);
      expect(document.cookie).not.toContain("nt-presentation");
    }
    document.cookie = "nt-appearance-test=; Max-Age=0; Path=/";
  });
});
