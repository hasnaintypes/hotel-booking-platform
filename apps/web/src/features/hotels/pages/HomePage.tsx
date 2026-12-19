import { apiErrorMessage } from "@hotel-booking/api-client";
import { useQuery } from "@tanstack/react-query";
import * as hotelsApi from "@/features/hotels/api";
import LatestDestinationCard from "@/features/hotels/components/LatestDestinationCard";
import Hero from "@/features/hotels/components/Hero";
import PageContainer from "@/shared/components/layout/PageContainer";
import { EmptyState, ErrorState, StaggerItem, StaggerScope } from "@hotel-booking/ui";
import { hotelKeys } from "@/shared/lib/query-keys";

/** Match LatestDestinationCard height so footer does not jump while hotels load */
const DEST_SKELETON_COUNT = 3;
const HOME_DESTINATIONS_LIMIT = 6;

const Home = () => {
  const {
    data: suggestions,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: hotelKeys.suggest({ limit: HOME_DESTINATIONS_LIMIT }),
    queryFn: () => hotelsApi.suggestHotels({ limit: HOME_DESTINATIONS_LIMIT }),
  });

  const handleSearch = (_searchData: unknown) => {
    // Search is handled by Hero → SearchContext / navigation
  };

  const destinations = suggestions?.data ?? [];

  return (
    <>
      {/* Hero paints blue bg immediately; its own StaggerItems animate copy/card */}
      <Hero onSearch={handleSearch} />

      <PageContainer className="py-6">
        <StaggerScope resetKey="home-destinations">
          <StaggerItem index={0} className="text-center mb-6">
            <h2 className="text-lg md:text-2xl font-medium text-gray-700">Latest Destinations</h2>
            <p className="text-sm md:text-lg text-gray-600 font-normal">
              Most recent destinations added by our hosts
            </p>
          </StaggerItem>

          {isError ? (
            <ErrorState
              message={apiErrorMessage(error, "Could not load destinations right now.")}
              onRetry={() => void refetch()}
            />
          ) : !isLoading && destinations.length === 0 ? (
            <EmptyState
              title="No destinations yet"
              description="New properties will appear here as hosts publish them."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
              {isLoading
                ? Array.from({ length: DEST_SKELETON_COUNT }, (_, i) => (
                    <div
                      key={`dest-skel-${i}`}
                      className="h-[350px] w-full rounded-2xl bg-gray-100 animate-pulse border border-gray-100"
                      aria-hidden
                    />
                  ))
                : destinations.map((hotel, i) => (
                    <StaggerItem key={hotel.id} index={1 + Math.min(i, 8)}>
                      <LatestDestinationCard hotel={hotel} />
                    </StaggerItem>
                  ))}
            </div>
          )}
        </StaggerScope>
      </PageContainer>
    </>
  );
};

export default Home;
