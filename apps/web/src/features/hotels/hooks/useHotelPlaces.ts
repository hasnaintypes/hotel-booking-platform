import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import * as hotelsApi from "@/features/hotels/api";
import type { HotelSuggestion } from "@hotel-booking/contracts";
import { hotelKeys } from "@/shared/lib/query-keys";
import {
  HOTEL_PLACES_TTL_MS,
  clearHotelPlacesCache,
  extractHotelPlaces,
  readHotelPlacesCache,
  writeHotelPlacesCache,
} from "@/shared/lib/hotel-places";

const POPULAR_DESTINATIONS_LIMIT = 12;
const TYPEAHEAD_LIMIT = 8;
const TYPEAHEAD_DEBOUNCE_MS = 250;

const useDebouncedValue = <T,>(value: T, delay: number): T => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
};

/**
 * Shared destination list for AdvancedSearch + SearchBar.
 * Uses the bounded suggest endpoint with a soft localStorage TTL; CRUD clears cache and
 * invalidates this key.
 */
export function useHotelPlaces() {
  const query = useQuery({
    queryKey: hotelKeys.places(),
    queryFn: async () => {
      const soft = readHotelPlacesCache();
      if (soft) return soft;

      const response = await hotelsApi.suggestHotels({ limit: POPULAR_DESTINATIONS_LIMIT });
      const places = extractHotelPlaces(response.data);
      writeHotelPlacesCache(places);
      return places;
    },
    staleTime: HOTEL_PLACES_TTL_MS,
  });

  useEffect(() => {
    // After invalidateHotelQueries clears LS, refetch must hit the network
    if (query.isError) clearHotelPlacesCache();
  }, [query.isError]);

  return {
    places: query.data ?? [],
    isLoadingPlaces: query.isLoading || query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}

/**
 * Debounced server-driven typeahead backed by GET /api/v1/hotels/suggest.
 * Never fetches until the trimmed query has at least one character.
 */
export function useHotelSuggestions(rawQuery: string) {
  const query = rawQuery.trim();
  const debouncedQuery = useDebouncedValue(query, TYPEAHEAD_DEBOUNCE_MS);
  const enabled = debouncedQuery.length > 0;

  const result = useQuery({
    queryKey: hotelKeys.suggest({ q: debouncedQuery, limit: TYPEAHEAD_LIMIT }),
    queryFn: () => hotelsApi.suggestHotels({ q: debouncedQuery, limit: TYPEAHEAD_LIMIT }),
    enabled,
    staleTime: HOTEL_PLACES_TTL_MS,
    placeholderData: (previous) => previous,
  });

  const suggestions: HotelSuggestion[] = enabled ? (result.data?.data ?? []) : [];

  return {
    suggestions,
    isLoadingSuggestions:
      enabled && (result.isLoading || (result.isFetching && suggestions.length === 0)),
    error: result.error,
  };
}
