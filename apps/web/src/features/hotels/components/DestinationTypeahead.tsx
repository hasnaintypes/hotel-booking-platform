import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import type { HotelSuggestion } from "@hotel-booking/contracts";
import { Input, SafeImage, cn } from "@hotel-booking/ui";
import { MapPin } from "lucide-react";
import { useHotelSuggestions } from "@/features/hotels/hooks/useHotelPlaces";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSelect: (suggestion: HotelSuggestion) => void;
  /** Accessible name for the combobox input. */
  label: string;
  placeholder?: string;
  id?: string;
  className?: string;
  inputClassName?: string;
  icon?: ReactNode;
};

/**
 * Accessible combobox backed by the bounded `/hotels/suggest` endpoint.
 * Supports arrow navigation, Enter to select and Escape to close.
 */
const DestinationTypeahead = ({
  value,
  onChange,
  onSelect,
  label,
  placeholder = "Where are you going?",
  id,
  className,
  inputClassName,
  icon,
}: Props) => {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const listboxId = `${generatedId}-listbox`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { suggestions, isLoadingSuggestions } = useHotelSuggestions(value);

  useEffect(() => {
    setActiveIndex(-1);
  }, [value]);

  const showList = open && value.trim().length > 0;
  const optionId = (index: number) => `${generatedId}-option-${index}`;

  const choose = (suggestion: HotelSuggestion) => {
    onSelect(suggestion);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!showList || suggestions.length === 0) {
      if (event.key === "Escape") setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className={cn("relative", className)}>
      {icon ? (
        <span className="pointer-events-none absolute left-3 top-1/2 z-10 -translate-y-1/2 text-gray-500">
          {icon}
        </span>
      ) : null}
      <Input
        id={inputId}
        type="text"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={showList ? listboxId : undefined}
        aria-activedescendant={
          showList && activeIndex >= 0 ? optionId(activeIndex) : undefined
        }
        autoComplete="off"
        placeholder={placeholder}
        className={inputClassName}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (value.trim().length > 0) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
      />

      {showList && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Hotel suggestions"
          className="absolute left-0 top-full z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-xl"
        >
          {suggestions.length === 0 ? (
            <li className="px-3 py-2 text-sm text-gray-600" role="presentation">
              {isLoadingSuggestions ? "Searching destinations…" : "No matching destinations"}
            </li>
          ) : (
            suggestions.map((suggestion, index) => (
              <li
                key={suggestion.id}
                id={optionId(index)}
                role="option"
                aria-selected={activeIndex === index}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm text-gray-700",
                  activeIndex === index ? "bg-primary-50" : "hover:bg-gray-50",
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(suggestion);
                }}
              >
                <SafeImage
                  src={suggestion.thumbnail}
                  alt=""
                  width={40}
                  height={40}
                  className="h-10 w-10 shrink-0 rounded-lg object-cover"
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-gray-800">
                    {suggestion.name}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-gray-600">
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {suggestion.city}, {suggestion.country}
                  </span>
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
};

export default DestinationTypeahead;
