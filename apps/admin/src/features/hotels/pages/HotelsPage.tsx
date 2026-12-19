import { useMemo } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import type { LegacyColumnDef } from "@tanstack/react-table/legacy";
import type { AdminHotel, CursorPage } from "@hotel-booking/contracts";
import { Badge, Button, DataTable, ErrorState, LoadMore, LoadingState } from "@hotel-booking/ui";
import { apiErrorMessage } from "@hotel-booking/api-client";
import { toast } from "sonner";
import { getHotelUrl } from "@/shared/lib/app-urls";
import { adminKeys } from "@/shared/lib/query-keys";
import { invalidateAdminCatalogs } from "@/shared/lib/query-invalidation";
import { flattenPages, mapInfiniteRows, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { fetchHotels, updateHotelActive } from "../api";

type HotelsCache = InfiniteData<CursorPage<AdminHotel>>;

/** Rows per cursor page — large enough to scan, small enough to stay fast. */
const HOTELS_PAGE_SIZE = 25;

const HotelsPage = () => {
  const queryClient = useQueryClient();
  const hotelsQuery = useInfiniteQuery({
    queryKey: adminKeys.hotels,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchHotels({ limit: HOTELS_PAGE_SIZE, cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });
  const hotels = flattenPages(hotelsQuery.data);

  const mutation = useMutation({
    mutationFn: ({ hotelId, isActive }: { hotelId: string; isActive: boolean }) =>
      updateHotelActive(hotelId, isActive),
    onMutate: async ({ hotelId, isActive }) => {
      await queryClient.cancelQueries({ queryKey: adminKeys.hotels });
      const previous = queryClient.getQueryData<HotelsCache>(adminKeys.hotels);

      queryClient.setQueryData<HotelsCache>(adminKeys.hotels, (data) =>
        mapInfiniteRows(data, (hotel) => (hotel._id === hotelId ? { ...hotel, isActive } : hotel)),
      );

      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(adminKeys.hotels, context.previous);
      }
      toast.error("Failed to update hotel", {
        description: apiErrorMessage(error, "Please try again in a moment."),
      });
    },
    onSuccess: () => {
      toast.success("Hotel status updated");
    },
    onSettled: async () => {
      await invalidateAdminCatalogs(queryClient);
    },
  });

  const columns = useMemo<LegacyColumnDef<AdminHotel, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Name",
        cell: ({ row }) => <span className="font-medium text-gray-700">{row.original.name}</span>,
      },
      {
        id: "location",
        accessorFn: (hotel) => `${hotel.city}, ${hotel.country}`,
        header: "Location",
      },
      {
        accessorKey: "pricePerNight",
        header: "Price",
        cell: ({ row }) => `£${row.original.pricePerNight}/night`,
      },
      {
        accessorKey: "totalBookings",
        header: "Bookings",
        cell: ({ row }) => <Badge variant="outline">{row.original.totalBookings ?? 0}</Badge>,
      },
      {
        id: "active",
        accessorFn: (hotel) => (hotel.isActive === false ? "inactive" : "active"),
        header: "Active",
        cell: ({ row }) => {
          const hotel = row.original;
          return (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate({
                  hotelId: hotel._id,
                  isActive: !hotel.isActive,
                })
              }
            >
              {hotel.isActive === false ? "Inactive — activate" : "Active — deactivate"}
            </Button>
          );
        },
      },
      {
        id: "view",
        header: "",
        cell: ({ row }) => (
          <a
            href={getHotelUrl(row.original._id)}
            className="text-sm text-primary-600 hover:text-primary-700"
          >
            View
          </a>
        ),
      },
    ],
    [mutation],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Hotels</h1>
        <p className="text-sm text-gray-500">All properties in the catalog</p>
      </div>

      {hotelsQuery.isLoading ? (
        <LoadingState message="Loading hotels…" />
      ) : hotelsQuery.isError ? (
        <ErrorState
          message={apiErrorMessage(hotelsQuery.error, "Could not load hotels.")}
          onRetry={() => void hotelsQuery.refetch()}
        />
      ) : (
        <>
          <DataTable columns={columns} data={hotels} searchPlaceholder="Search hotels…" />
          <LoadMore
            hasMore={hotelsQuery.hasNextPage}
            isFetching={hotelsQuery.isFetchingNextPage}
            onClick={() => void hotelsQuery.fetchNextPage()}
          />
        </>
      )}
    </div>
  );
};

export default HotelsPage;
