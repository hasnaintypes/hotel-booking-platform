import { HOTEL_PLACES_QUERY_KEY } from "@/shared/lib/hotel-places";

export const authKeys = {
  all: ["auth"] as const,
  currentUser: () => [...authKeys.all, "currentUser"] as const,
};

export const hotelKeys = {
  all: ["hotels"] as const,
  search: (params: Record<string, unknown>) => [...hotelKeys.all, "search", params] as const,
  suggest: (params: { q?: string; limit?: number }) =>
    [...hotelKeys.all, "suggest", params] as const,
  places: () => [HOTEL_PLACES_QUERY_KEY] as const,
  home: () => [...hotelKeys.all, "home"] as const,
  detail: (hotelId: string) => [...hotelKeys.all, "detail", hotelId] as const,
  mineDetail: (hotelId: string) => [...hotelKeys.all, "mineDetail", hotelId] as const,
  reviews: (hotelId: string) => [...hotelKeys.all, "reviews", hotelId] as const,
  mine: () => [...hotelKeys.all, "mine"] as const,
  bookings: (hotelId: string) => [...hotelKeys.all, "bookings", hotelId] as const,
};

export const bookingKeys = {
  all: ["bookings"] as const,
  mine: () => [...bookingKeys.all, "mine"] as const,
  detail: (reference: string) => [...bookingKeys.all, "detail", reference] as const,
};

export const systemKeys = {
  all: ["system"] as const,
  health: () => [...systemKeys.all, "health"] as const,
  detailedHealth: () => [...systemKeys.all, "detailedHealth"] as const,
};
