import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { LegacyColumnDef } from "@tanstack/react-table/legacy";
import type { Review } from "@hotel-booking/contracts";
import { Badge, DataTable, ErrorState, LoadMore, LoadingState } from "@hotel-booking/ui";
import { apiErrorMessage } from "@hotel-booking/api-client";
import { getHotelUrl } from "@/shared/lib/app-urls";
import { adminKeys } from "@/shared/lib/query-keys";
import { flattenPages, nextCursorPageParam } from "@/shared/lib/infinite-pages";
import { fetchReviews } from "../api";

const ReviewsPage = () => {
  const reviewsQuery = useInfiniteQuery({
    queryKey: adminKeys.reviewsList(),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchReviews({ cursor: pageParam }),
    getNextPageParam: nextCursorPageParam,
  });
  const reviews = flattenPages(reviewsQuery.data);

  const columns = useMemo<LegacyColumnDef<Review, unknown>[]>(
    () => [
      {
        accessorKey: "rating",
        header: "Rating",
        cell: ({ row }) => <Badge variant="outline">{row.original.rating}★</Badge>,
      },
      {
        id: "verified",
        accessorFn: (review) => (review.isVerified ? "Verified" : ""),
        header: "Verified",
        cell: ({ row }) =>
          row.original.isVerified ? (
            <Badge className="bg-green-100 text-green-800">Verified</Badge>
          ) : (
            "—"
          ),
      },
      {
        accessorKey: "comment",
        header: "Comment",
        cell: ({ row }) => (
          <p className="line-clamp-3 max-w-md whitespace-pre-line text-sm text-gray-700">
            {row.original.comment}
          </p>
        ),
      },
      {
        id: "hotel",
        accessorKey: "hotelId",
        header: "Hotel",
        cell: ({ row }) => (
          <a
            href={getHotelUrl(row.original.hotelId)}
            className="text-xs text-primary-600 hover:text-primary-700"
          >
            Hotel {row.original.hotelId.slice(-6)}
          </a>
        ),
      },
      {
        id: "date",
        accessorFn: (review) =>
          review.createdAt ? new Date(review.createdAt).toLocaleDateString() : "",
        header: "Date",
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-medium text-gray-700 md:text-2xl">Reviews</h1>
        <p className="text-sm text-gray-500">Guest feedback across hotels</p>
      </div>

      {reviewsQuery.isLoading ? (
        <LoadingState message="Loading reviews…" />
      ) : reviewsQuery.isError ? (
        <ErrorState
          message={apiErrorMessage(reviewsQuery.error, "Could not load reviews.")}
          onRetry={() => void reviewsQuery.refetch()}
        />
      ) : (
        <>
          <DataTable columns={columns} data={reviews} searchPlaceholder="Search loaded reviews…" />
          <LoadMore
            hasMore={reviewsQuery.hasNextPage}
            isFetching={reviewsQuery.isFetchingNextPage}
            onClick={() => void reviewsQuery.fetchNextPage()}
          />
        </>
      )}
    </div>
  );
};

export default ReviewsPage;
