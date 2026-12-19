import { Link } from "react-router-dom";
import type { HotelSuggestion } from "@hotel-booking/contracts";
import { MapPin } from "lucide-react";
import { SafeImage } from "@hotel-booking/ui";

type Props = {
  hotel: HotelSuggestion;
};

const LatestDestinationCard = ({ hotel }: Props) => {
  return (
    <Link
      to={`/detail/${hotel.id}`}
      className="group relative cursor-pointer overflow-hidden rounded-2xl shadow-soft transition-all duration-300 hover:shadow-large bg-white flex flex-col w-full h-[350px] border border-gray-10"
      style={{ minWidth: 320, maxWidth: 500 }}
    >
      <div className="w-full h-full relative">
        <SafeImage
          src={hotel.thumbnail}
          alt={hotel.name}
          fill
          className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
        />

        {/* Overlay Gradient */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent" />
      </div>

      <div className="absolute bottom-0 p-6 w-full">
        <div className="space-y-2">
          <h3 className="text-white font-medium text-lg md:text-2xl tracking-tight group-hover:text-primary-200 transition-colors">
            {hotel.name}
          </h3>

          <div className="flex items-center space-x-4 text-white">
            <div className="flex items-center space-x-1">
              <MapPin className="w-4 h-4" aria-hidden="true" />
              <span className="text-sm font-medium">
                {hotel.city}, {hotel.country}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end pt-2">
            <div className="bg-white/20 backdrop-blur-sm rounded-xl px-3 py-1 hover:bg-white/30 transition-colors">
              <span className="text-sm font-medium text-white">View Details</span>
            </div>
          </div>
        </div>
      </div>
    </Link>
  );
};

export default LatestDestinationCard;
