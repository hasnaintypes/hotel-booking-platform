import { fireEvent, render, screen } from "@testing-library/react";
import type { HotelSuggestion } from "@hotel-booking/contracts";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoSeriousViolations } from "@/test/axe";
import DestinationTypeahead from "./DestinationTypeahead";

const mocks = vi.hoisted(() => ({ useHotelSuggestions: vi.fn() }));

vi.mock("@/features/hotels/hooks/useHotelPlaces", () => ({
  useHotelSuggestions: mocks.useHotelSuggestions,
}));

const brighton: HotelSuggestion = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Brighton Grand",
  city: "Brighton",
  country: "United Kingdom",
  thumbnail: null,
};

const Harness = () => {
  const [value, setValue] = useState("");
  return (
    <DestinationTypeahead
      value={value}
      onChange={setValue}
      onSelect={(suggestion) => setValue(suggestion.city)}
      label="Destination"
    />
  );
};

describe("DestinationTypeahead", () => {
  beforeEach(() => {
    mocks.useHotelSuggestions.mockReset().mockReturnValue({
      suggestions: [brighton],
      isLoadingSuggestions: false,
    });
  });

  it("renders an accessible combobox with no listbox until the user types", () => {
    render(<Harness />);

    const input = screen.getByRole("combobox", { name: "Destination" });
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-controls");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("opens suggestions while typing and selects one with the keyboard", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Destination" });

    fireEvent.change(input, { target: { value: "Bri" } });

    expect(screen.getByRole("listbox", { name: "Hotel suggestions" })).toBeInTheDocument();
    const option = screen.getByRole("option", { name: /Brighton Grand/ });
    expect(option).toHaveTextContent("Brighton, United Kingdom");
    expect(mocks.useHotelSuggestions).toHaveBeenLastCalledWith("Bri");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(option).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(input).toHaveValue("Brighton");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("closes on Escape and selects on click", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Destination" });

    fireEvent.change(input, { target: { value: "Bri" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Brig" } });
    fireEvent.mouseDown(screen.getByRole("option", { name: /Brighton Grand/ }));
    expect(input).toHaveValue("Brighton");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("has no serious accessibility violations while the listbox is open", async () => {
    const { container } = render(<Harness />);
    fireEvent.change(screen.getByRole("combobox", { name: "Destination" }), {
      target: { value: "Bri" },
    });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Destination" }), {
      key: "ArrowDown",
    });

    await expectNoSeriousViolations(container);
  });
});
