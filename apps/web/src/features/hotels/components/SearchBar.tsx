import { FormEvent, useState } from "react";
import useSearchContext from "@/features/hotels/hooks/useSearchContext";
import DestinationTypeahead from "@/features/hotels/components/DestinationTypeahead";
import { MdTravelExplore } from "react-icons/md";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { useNavigate } from "react-router-dom";
import { Button } from "@hotel-booking/ui";
import { Input } from "@hotel-booking/ui";
import { Card, CardContent } from "@hotel-booking/ui";

const SearchBar = () => {
  const navigate = useNavigate();
  const search = useSearchContext();

  const [destination, setDestination] = useState<string>(search.destination);
  const [checkIn, setCheckIn] = useState<Date>(search.checkIn);
  const [checkOut, setCheckOut] = useState<Date>(search.checkOut);
  const [adultCount, setAdultCount] = useState<number>(search.adultCount);
  const [childCount, setChildCount] = useState<number>(search.childCount);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();

    // Allow empty destination to show all hotels
    if (!destination || destination.trim() === "") {
      search.saveSearchValues("", checkIn, checkOut, adultCount, childCount);
      navigate("/search");

      setTimeout(() => {
        setDestination("");
        setCheckIn(minDate);
        setCheckOut(minDate);
        setAdultCount(1);
        setChildCount(0);
      }, 100);
      return;
    }

    search.saveSearchValues(destination.trim(), checkIn, checkOut, adultCount, childCount);
    navigate("/search");

    setTimeout(() => {
      setDestination("");
      setCheckIn(minDate);
      setCheckOut(minDate);
      setAdultCount(1);
      setChildCount(0);
    }, 100);
  };

  const handleClear = () => {
    setDestination("");
    setCheckIn(minDate);
    setCheckOut(minDate);
    setAdultCount(1);
    setChildCount(0);
    search.clearSearchValues();
  };

  const minDate = new Date();
  const maxDate = new Date();
  maxDate.setFullYear(maxDate.getFullYear() + 1);

  return (
    <Card className="p-4">
      <CardContent className="p-0">
        <form
          onSubmit={handleSubmit}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 items-center gap-4"
          autoComplete="off"
        >
          <div className="flex flex-row items-center flex-1 sm:col-span-2 lg:col-span-1">
            <DestinationTypeahead
              className="w-full"
              value={destination}
              onChange={setDestination}
              onSelect={(suggestion) => {
                setDestination(suggestion.city.trim() || suggestion.name);
              }}
              label="Destination"
              placeholder="Where are you going?"
              inputClassName="pl-10"
              icon={<MdTravelExplore size={20} className="text-gray-500" aria-hidden="true" />}
            />
          </div>

          <div className="sm:col-span-1">
            <DatePicker
              selected={checkIn}
              onChange={(date: Date | null) => setCheckIn(date as Date)}
              selectsStart
              startDate={checkIn}
              endDate={checkOut}
              minDate={minDate}
              maxDate={maxDate}
              placeholderText="Check-in Date"
              ariaLabel="Check-in date"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-0 focus-visible:border-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
              wrapperClassName="min-w-full"
            />
          </div>
          <div className="sm:col-span-1">
            <DatePicker
              selected={checkOut}
              onChange={(date: Date | null) => setCheckOut(date as Date)}
              selectsStart
              startDate={checkIn}
              endDate={checkOut}
              minDate={minDate}
              maxDate={maxDate}
              placeholderText="Check-out Date"
              ariaLabel="Check-out date"
              className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-0 focus-visible:border-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
              wrapperClassName="min-w-full"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-3 sm:col-span-2 lg:col-span-1">
            <div className="flex items-center gap-2">
              <label
                htmlFor="search-adults"
                className="text-sm text-muted-foreground whitespace-nowrap"
              >
                Adults:
              </label>
              <Input
                id="search-adults"
                type="number"
                min={1}
                max={20}
                value={adultCount}
                onChange={(event) => setAdultCount(parseInt(event.target.value))}
                className="w-16"
              />
            </div>
            <div className="flex items-center gap-2">
              <label
                htmlFor="search-children"
                className="text-sm text-muted-foreground whitespace-nowrap"
              >
                Children:
              </label>
              <Input
                id="search-children"
                type="number"
                min={0}
                max={20}
                value={childCount}
                onChange={(event) => setChildCount(parseInt(event.target.value))}
                className="w-16"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:col-span-2 lg:col-span-1">
            <Button
              type="submit"
              className="flex-1 items-center text-white bg-primary-600 px-6 py-2 rounded-xl font-medium hover:bg-primary-500 hover:shadow-medium transition-all duration-200 group"
            >
              Search
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="flex-1 items-center text-white bg-gray-500 px-6 py-2 rounded-xl font-medium hover:bg-gray-400 hover:shadow-medium transition-all duration-200 group"
              onClick={handleClear}
            >
              Clear
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};

export default SearchBar;
