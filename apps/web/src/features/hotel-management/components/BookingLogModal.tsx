import React, { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { hotelKeys } from "@/shared/lib/query-keys";
import * as hotelManagementApi from "@/features/hotel-management/api";
import type { Booking } from "@hotel-booking/contracts";
import { apiErrorMessage } from "@hotel-booking/api-client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@hotel-booking/ui";
import { Badge, EmptyState, ErrorState, LoadMore, LoadingState } from "@hotel-booking/ui";
import { Card, CardContent, CardHeader } from "@hotel-booking/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hotel-booking/ui";
import { SelectOptionLabel } from "@hotel-booking/ui";
import CancelBookingButton from "@/features/bookings/components/CancelBookingButton";
import {
  Calendar,
  CalendarClock,
  CalendarPlus,
  History,
  Clock,
  Users,
  Phone,
  Mail,
  Building2,
  Star,
  CreditCard,
  FileText,
  Filter,
  List,
  CheckCircle2,
  XCircle,
  BadgeCheck,
  RotateCcw,
} from "lucide-react";

interface BookingLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  hotelId: string;
  hotelName: string;
}

/** Bookings fetched per page inside the log; older stays stream in with "Load more". */
const BOOKING_LOG_PAGE_SIZE = 25;

const BookingLogModal: React.FC<BookingLogModalProps> = ({
  isOpen,
  onClose,
  hotelId,
  hotelName,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<string>("all");

  const {
    data: bookingPages,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: hotelKeys.bookings(hotelId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      hotelManagementApi.fetchHotelBookings(hotelId, {
        limit: BOOKING_LOG_PAGE_SIZE,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.pageInfo.nextCursor ?? undefined,
    enabled: isOpen && !!hotelId,
  });
  const bookings = bookingPages?.pages.flatMap((page) => page.data);

  const getStatusColor = (status: string | undefined) => {
    switch (status) {
      case "confirmed":
        return "bg-green-100 text-green-800 border-green-200";
      case "pending_payment":
        return "bg-yellow-100 text-yellow-800 border-yellow-200";
      case "authorized":
      case "confirming":
      case "cancelling":
        return "bg-blue-100 text-blue-800 border-blue-200";
      case "cancelled":
      case "failed":
        return "bg-red-100 text-red-800 border-red-200";
      case "needs_review":
        return "bg-purple-100 text-purple-800 border-purple-200";
      case "expired":
      default:
        return "bg-gray-100 text-gray-700 border-gray-200";
    }
  };

  const getPaymentStatusColor = (paymentStatus: string | undefined) => {
    switch (paymentStatus) {
      case "paid":
        return "bg-green-100 text-green-800 border-green-200";
      case "pending":
        return "bg-yellow-100 text-yellow-800 border-yellow-200";
      case "failed":
        return "bg-red-100 text-red-800 border-red-200";
      case "refunded":
        return "bg-purple-100 text-purple-800 border-purple-200";
      default:
        return "bg-gray-100 text-gray-700 border-gray-200";
    }
  };

  const getDateCategory = (checkIn: string) => {
    const today = new Date();
    const checkInDate = new Date(checkIn);
    const diffTime = checkInDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return "past";
    } else if (diffDays <= 7) {
      return "upcoming";
    } else {
      return "future";
    }
  };

  const filteredBookings = bookings?.filter((booking: Booking) => {
    const statusMatch = statusFilter === "all" || booking.status === statusFilter;
    const dateMatch = dateFilter === "all" || getDateCategory(booking.checkIn) === dateFilter;
    return statusMatch && dateMatch;
  });

  const groupedBookings = filteredBookings?.reduce((groups: any, booking: Booking) => {
    const category = getDateCategory(booking.checkIn);
    if (!groups[category]) {
      groups[category] = [];
    }
    groups[category].push(booking);
    return groups;
  }, {});

  const getCategoryTitle = (category: string) => {
    switch (category) {
      case "upcoming":
        return "Upcoming Bookings (Next 7 Days)";
      case "future":
        return "Future Bookings";
      case "past":
        return "Past Bookings";
      default:
        return "All Bookings";
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case "upcoming":
        return <Calendar className="w-4 h-4 text-orange-500" />;
      case "future":
        return <Calendar className="w-4 h-4 text-blue-500" />;
      case "past":
        return <Calendar className="w-4 h-4 text-gray-500" />;
      default:
        return <Calendar className="w-4 h-4" />;
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-6xl max-h-[90vh] min-h-[600px] overflow-y-auto bg-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3 pr-8 text-lg font-medium text-gray-700 md:text-2xl">
            <Building2 className="h-6 w-6 text-primary-600" aria-hidden="true" />
            Booking Log - {hotelName}
          </DialogTitle>
          <DialogDescription className="text-sm text-gray-600">
            Manage and track all bookings for this hotel
          </DialogDescription>
        </DialogHeader>

        {/* Filters */}
        <div className="flex flex-wrap gap-4 p-4 bg-gray-50 rounded-xl">
          <div className="flex items-center space-x-2">
            <Filter className="w-4 h-4 text-gray-600" />
            <span className="text-sm font-medium text-gray-700">Filters:</span>
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-9 w-[160px]" aria-label="Filter by booking status">
              <SelectValue placeholder="All Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                <SelectOptionLabel icon={List}>All Status</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="pending_payment">
                <SelectOptionLabel icon={Clock}>Pending payment</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="authorized">
                <SelectOptionLabel icon={CreditCard}>Authorized</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="confirming">
                <SelectOptionLabel icon={Clock}>Confirming</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="confirmed">
                <SelectOptionLabel icon={CheckCircle2}>Confirmed</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="cancelling">
                <SelectOptionLabel icon={Clock}>Cancelling</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="cancelled">
                <SelectOptionLabel icon={XCircle}>Cancelled</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="failed">
                <SelectOptionLabel icon={XCircle}>Failed</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="expired">
                <SelectOptionLabel icon={RotateCcw}>Expired</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="needs_review">
                <SelectOptionLabel icon={BadgeCheck}>Needs review</SelectOptionLabel>
              </SelectItem>
            </SelectContent>
          </Select>

          <Select value={dateFilter} onValueChange={setDateFilter}>
            <SelectTrigger className="h-9 w-[200px]" aria-label="Filter by stay date">
              <SelectValue placeholder="All Dates" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                <SelectOptionLabel icon={Calendar}>All Dates</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="upcoming">
                <SelectOptionLabel icon={CalendarClock}>Upcoming (Next 7 Days)</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="future">
                <SelectOptionLabel icon={CalendarPlus}>Future</SelectOptionLabel>
              </SelectItem>
              <SelectItem value="past">
                <SelectOptionLabel icon={History}>Past</SelectOptionLabel>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Booking Statistics */}
        {bookings && bookings.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-600">Total Bookings</p>
                    <p className="text-lg md:text-2xl font-medium text-gray-700">
                      {bookings.length}
                    </p>
                  </div>
                  <div className="bg-blue-100 p-2 rounded-xl">
                    <Users className="w-5 h-5 text-blue-600" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-600">Confirmed</p>
                    <p className="text-lg md:text-2xl font-medium text-green-600">
                      {bookings.filter((b: Booking) => b.status === "confirmed").length}
                    </p>
                  </div>
                  <div className="bg-green-100 p-2 rounded-xl">
                    <Star className="w-5 h-5 text-green-600" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-600">Total Revenue</p>
                    <p className="text-lg md:text-2xl font-medium text-gray-700">
                      £
                      {bookings
                        .filter((b: Booking) => b.paymentStatus === "paid")
                        .reduce((sum: number, b: Booking) => sum + (b.totalCost || 0), 0)
                        .toLocaleString()}
                    </p>
                  </div>
                  <div className="bg-yellow-100 p-2 rounded-xl">
                    <CreditCard className="w-5 h-5 text-yellow-600" />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-600">Pending</p>
                    <p className="text-lg md:text-2xl font-medium text-yellow-600">
                      {
                        bookings.filter(
                          (b: Booking) =>
                            b.status === "pending_payment" ||
                            b.status === "authorized" ||
                            b.status === "confirming",
                        ).length
                      }
                    </p>
                  </div>
                  <div className="bg-yellow-100 p-2 rounded-xl">
                    <Clock className="w-5 h-5 text-yellow-600" />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Cancelled count strip for status alignment with My Hotels */}
        {bookings && bookings.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2 text-sm">
            <Badge className="bg-blue-100 text-blue-800 border-blue-200 border">
              Upcoming:{" "}
              {
                bookings.filter(
                  (b: Booking) =>
                    (b.status === "pending_payment" ||
                      b.status === "authorized" ||
                      b.status === "confirming" ||
                      b.status === "confirmed") &&
                    new Date(b.checkIn) > new Date(),
                ).length
              }
            </Badge>
            <Badge className="bg-blue-100 text-blue-800 border-blue-200 border">
              Completed:{" "}
              {
                bookings.filter(
                  (b: Booking) => b.status === "confirmed" && new Date(b.checkOut) < new Date(),
                ).length
              }
            </Badge>
            <Badge className="bg-red-100 text-red-800 border-red-200 border">
              Cancelled: {bookings.filter((b: Booking) => b.status === "cancelled").length}
            </Badge>
          </div>
        )}

        {/* Bookings List Container */}
        <div className="flex-1 flex flex-col">
          {/* Bookings List */}
          <div className="space-y-6 flex-1 min-h-[400px]">
            {isLoading ? (
              <LoadingState message="Loading bookings…" />
            ) : isError ? (
              <ErrorState
                message={apiErrorMessage(error, "Could not load bookings for this hotel.")}
                onRetry={() => void refetch()}
              />
            ) : !bookings || bookings.length === 0 ? (
              <EmptyState
                title="No Bookings Found"
                description="This hotel doesn't have any bookings yet. When guests book a stay, their details and payment information will appear here."
                icon={<Building2 className="h-16 w-16" />}
              />
            ) : !filteredBookings || filteredBookings.length === 0 ? (
              <div className="text-center py-12 flex flex-col items-center justify-center h-full">
                <Filter className="w-16 h-16 text-gray-400 mb-4" />
                <h3 className="text-xl font-medium text-gray-600 mb-2">No Matching Bookings</h3>
                <p className="text-gray-500 mb-4">
                  No bookings match your current filter criteria.
                </p>
                <div className="bg-yellow-50 rounded-xl p-4 max-w-md">
                  <p className="text-sm text-yellow-700">
                    Try adjusting your filters:
                    {statusFilter !== "all" && (
                      <span className="block mt-1">
                        • Status: Currently filtering for "{statusFilter}" bookings
                      </span>
                    )}
                    {dateFilter !== "all" && (
                      <span className="block mt-1">
                        • Date: Currently filtering for "{dateFilter}" bookings
                      </span>
                    )}
                  </p>
                </div>
              </div>
            ) : (
              Object.entries(groupedBookings || {}).map(
                ([category, categoryBookings]: [string, any]) => (
                  <div key={category} className="space-y-4">
                    <div className="flex items-center space-x-2">
                      {getCategoryIcon(category)}
                      <h3 className="text-lg font-medium text-gray-700">
                        {getCategoryTitle(category)}
                      </h3>
                      <Badge variant="outline" className="ml-2">
                        {categoryBookings.length} booking
                        {categoryBookings.length !== 1 ? "s" : ""}
                      </Badge>
                    </div>

                    <div className="space-y-4">
                      {categoryBookings.map((booking: Booking) => (
                        <Card key={booking._id} className="hover:shadow-xl transition-shadow">
                          <CardHeader className="pb-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-3">
                                <div className="bg-primary-100 p-2 rounded-xl">
                                  <Users className="w-5 h-5 text-primary-600" />
                                </div>
                                <div>
                                  <h4 className="font-medium text-gray-700">
                                    {booking.firstName} {booking.lastName}
                                  </h4>
                                  <p className="text-sm text-gray-600">
                                    Booking #{booking._id.slice(-8).toUpperCase()}
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center space-x-2">
                                <Badge className={getStatusColor(booking.status)}>
                                  {booking.status}
                                </Badge>
                                <Badge className={getPaymentStatusColor(booking.paymentStatus)}>
                                  {booking.paymentStatus}
                                </Badge>
                              </div>
                            </div>
                          </CardHeader>

                          <CardContent className="pt-0">
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                              {/* Guest Information */}
                              <div className="space-y-2">
                                <div className="flex items-center space-x-2 text-sm">
                                  <Mail className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">{booking.email}</span>
                                </div>
                                <div className="flex items-center space-x-2 text-sm">
                                  <Phone className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">{booking.phone}</span>
                                </div>
                                <div className="flex items-center space-x-2 text-sm">
                                  <Users className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">
                                    {booking.adultCount} adults, {booking.childCount} children
                                  </span>
                                </div>
                              </div>

                              {/* Stay Information */}
                              <div className="space-y-2">
                                <div className="flex items-center space-x-2 text-sm">
                                  <Calendar className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">
                                    Check-in: {new Date(booking.checkIn).toLocaleDateString()}
                                  </span>
                                </div>
                                <div className="flex items-center space-x-2 text-sm">
                                  <Calendar className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">
                                    Check-out: {new Date(booking.checkOut).toLocaleDateString()}
                                  </span>
                                </div>
                                <div className="flex items-center space-x-2 text-sm">
                                  <Clock className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">
                                    Booked:{" "}
                                    {booking.createdAt
                                      ? new Date(booking.createdAt).toLocaleDateString()
                                      : "N/A"}
                                  </span>
                                </div>
                              </div>

                              {/* Financial Information */}
                              <div className="space-y-2">
                                <div className="flex items-center space-x-2 text-sm">
                                  <CreditCard className="w-4 h-4 text-gray-500" />
                                  <span className="text-gray-700">
                                    Total: £{booking.totalCost?.toLocaleString()}
                                  </span>
                                </div>
                                {booking.refundAmount !== undefined && booking.refundAmount > 0 && (
                                  <div className="flex items-center space-x-2 text-sm">
                                    <CreditCard className="w-4 h-4 text-red-500" />
                                    <span className="text-red-700">
                                      Refunded: £{booking.refundAmount.toLocaleString()}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Special Requests */}
                            {booking.specialRequests && (
                              <div className="mt-4 p-3 bg-blue-50 rounded-xl">
                                <div className="flex items-start space-x-2">
                                  <FileText className="w-4 h-4 text-blue-600  flex-shrink-0" />
                                  <div>
                                    <p className="text-sm font-medium text-blue-800 mb-1">
                                      Special Requests:
                                    </p>
                                    <p className="text-sm text-blue-700">
                                      {booking.specialRequests}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            )}

                            {booking.cancellationReason && (
                              <div className="mt-4 p-3 bg-red-50 rounded-xl">
                                <p className="text-sm font-medium text-red-800 mb-1">
                                  Cancellation reason
                                </p>
                                <p className="text-sm text-red-700">{booking.cancellationReason}</p>
                              </div>
                            )}

                            <CancelBookingButton booking={booking} className="mt-4" />
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </div>
                ),
              )
            )}
          </div>

          <LoadMore
            hasMore={Boolean(hasNextPage)}
            isFetching={isFetchingNextPage}
            onClick={() => void fetchNextPage()}
            label="Load more bookings"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default BookingLogModal;
