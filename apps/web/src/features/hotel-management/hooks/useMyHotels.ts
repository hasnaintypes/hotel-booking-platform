import { infiniteQueryOptions } from "@tanstack/react-query";
import type { CursorPage, ManageHotelListItem } from "@hotel-booking/contracts";
import { hotelKeys } from "@/shared/lib/query-keys";
import * as hotelManagementApi from "@/features/hotel-management/api";

/** Cards per server page on My Hotels; the grid renders two per row. */
export const MY_HOTELS_PAGE_SIZE = 12;

/**
 * Shared by the My Hotels page and the nav hover prefetch so both read the same infinite cache
 * entry instead of seeding a flat list that the page cannot paginate.
 */
export const myHotelsQueryOptions = infiniteQueryOptions({
  queryKey: hotelKeys.mine(),
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam }) =>
    hotelManagementApi.fetchMyHotels({ limit: MY_HOTELS_PAGE_SIZE, cursor: pageParam }),
  getNextPageParam: (lastPage: CursorPage<ManageHotelListItem>) =>
    lastPage.pageInfo.nextCursor ?? undefined,
});
