import { buildCancellationPolicy } from "@hotel-booking/pricing";
import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  SupplierAdapter,
  SupplierBookRequest,
  SupplierBooking,
  SupplierBookingLookup,
  SupplierBookingStatus,
  SupplierCallContext,
  SupplierCancelRequest,
  SupplierCancelResult,
  SupplierCapabilities,
  SupplierCheckRateRequest,
  SupplierCheckRateResult,
  SupplierContentRequest,
  SupplierHealth,
  SupplierHotelContent,
  SupplierOffer,
  SupplierSearchRequest,
} from "../src/index.js";

const capabilities: SupplierCapabilities = {
  operations: [
    "searchAvailability",
    "checkRate",
    "book",
    "cancel",
    "getBooking",
    "fetchContent",
    "healthCheck",
  ],
  markets: ["GB"],
  currencies: ["GBP"],
  confirmationModes: ["instant"],
};

const offer = (supplierId: string): SupplierOffer => ({
  supplierId,
  hotelId: "hotel-1",
  rateKey: { token: "opaque-token", expiresAt: new Date("2026-12-20T10:00:00.000Z") },
  checkIn: "2027-01-10",
  checkOut: "2027-01-12",
  occupancy: { adultCount: 2, childCount: 0 },
  boardBasis: "breakfast",
  price: { currency: "GBP", netAmountMinor: 20000, taxesMinor: 2000, feesMinor: 500 },
  cancellationPolicy: buildCancellationPolicy({
    source: "supplier",
    freeCancelHoursBeforeArrival: 48,
    penalty: { type: "nights", nights: 1 },
  }),
  expiresAt: new Date("2026-12-20T10:00:00.000Z"),
});

const booking = (supplierId: string): SupplierBooking => ({
  supplierReference: `${supplierId}-ref-1`,
  clientReference: "client-ref-1",
  status: "confirmed",
  confirmationMode: "instant",
});

class MockSupplierAdapter implements SupplierAdapter {
  readonly supplierId = "mock";
  readonly capabilities = capabilities;

  async searchAvailability(
    _request: SupplierSearchRequest,
    _context?: SupplierCallContext,
  ): Promise<readonly SupplierOffer[]> {
    return [offer("mock")];
  }

  async checkRate(
    request: SupplierCheckRateRequest,
    _context?: SupplierCallContext,
  ): Promise<SupplierCheckRateResult> {
    return { available: true, offer: request.offer };
  }

  async book(request: SupplierBookRequest): Promise<SupplierBooking> {
    if (!request.clientReference) throw new Error("clientReference is required");
    return { ...booking("mock"), clientReference: request.clientReference };
  }

  async cancel(request: SupplierCancelRequest): Promise<SupplierCancelResult> {
    return { supplierReference: request.supplierReference, status: "cancelled" };
  }

  async getBooking(request: SupplierBookingLookup): Promise<SupplierBooking | null> {
    return request.clientReference === "missing" ? null : booking("mock");
  }

  async fetchContent(_request: SupplierContentRequest): Promise<readonly SupplierHotelContent[]> {
    return [{ supplierHotelId: "supplier-hotel-1", name: "Mock Hotel" }];
  }

  async healthCheck(): Promise<SupplierHealth> {
    return { status: "ok", checkedAt: new Date("2026-12-20T09:00:00.000Z") };
  }
}

/** A stub of a real adapter, proving the contract is not tied to the mock implementation. */
class StubTravelgateAdapter implements SupplierAdapter {
  readonly supplierId = "travelgate";
  readonly capabilities = capabilities;

  async searchAvailability(): Promise<readonly SupplierOffer[]> {
    return [offer("travelgate")];
  }

  async checkRate(): Promise<SupplierCheckRateResult> {
    return { available: false, reason: "not connected in M4-01" };
  }

  async book(): Promise<SupplierBooking> {
    return booking("travelgate");
  }

  async cancel(): Promise<SupplierCancelResult> {
    return { supplierReference: "travelgate-ref-1", status: "pending" };
  }

  async getBooking(): Promise<SupplierBooking | null> {
    return null;
  }

  async fetchContent(): Promise<readonly SupplierHotelContent[]> {
    return [];
  }

  async healthCheck(): Promise<SupplierHealth> {
    return { status: "degraded", checkedAt: new Date("2026-12-20T09:00:00.000Z") };
  }
}

class MissingHealthCheckAdapter {
  readonly supplierId = "broken";
  readonly capabilities = capabilities;

  async searchAvailability(): Promise<readonly SupplierOffer[]> {
    return [];
  }

  async checkRate(): Promise<SupplierCheckRateResult> {
    return { available: false };
  }

  async book(): Promise<SupplierBooking> {
    return booking("broken");
  }

  async cancel(): Promise<SupplierCancelResult> {
    return { supplierReference: "broken-ref-1", status: "cancelled" };
  }

  async getBooking(): Promise<SupplierBooking | null> {
    return null;
  }

  async fetchContent(): Promise<readonly SupplierHotelContent[]> {
    return [];
  }
}

// @ts-expect-error SupplierAdapter requires healthCheck; a partial object must not compile.
const incompleteAdapter: SupplierAdapter = new MissingHealthCheckAdapter();

describe("supplier adapter contract", () => {
  it("models unknown booking and cancellation outcomes explicitly", () => {
    const unknownBooking: SupplierBooking = {
      supplierReference: "travelgate-ref-2",
      clientReference: "client-ref-2",
      status: "unknown",
      confirmationMode: "on_request",
    };
    const pendingCancel: SupplierCancelResult = {
      supplierReference: "travelgate-ref-2",
      status: "pending",
    };
    const unknownCancel: SupplierCancelResult = {
      supplierReference: "travelgate-ref-2",
      status: "unknown",
    };

    expectTypeOf<SupplierBookingStatus>().toEqualTypeOf<
      "pending" | "confirmed" | "cancelled" | "unknown"
    >();
    expectTypeOf<SupplierCancelResult["status"]>().toEqualTypeOf<
      "cancelled" | "pending" | "unknown"
    >();
    expect(unknownBooking.status).toBe("unknown");
    expect(pendingCancel.status).toBe("pending");
    expect(unknownCancel.status).toBe("unknown");
  });

  it("is satisfied by both a mock adapter and a stub real adapter", async () => {
    const mock: SupplierAdapter = new MockSupplierAdapter();
    const real: SupplierAdapter = new StubTravelgateAdapter();
    expectTypeOf<MockSupplierAdapter>().toMatchTypeOf<SupplierAdapter>();
    expectTypeOf<StubTravelgateAdapter>().toMatchTypeOf<SupplierAdapter>();

    expect(
      await mock.searchAvailability({
        checkIn: "2027-01-10",
        checkOut: "2027-01-12",
        occupancy: { adultCount: 2, childCount: 0 },
      }),
    ).toHaveLength(1);
    expect(
      (
        await real.searchAvailability({
          checkIn: "2027-01-10",
          checkOut: "2027-01-12",
          occupancy: { adultCount: 2, childCount: 0 },
        })
      ).length,
    ).toBe(1);
    expect(
      (
        await mock.book({
          offer: offer("mock"),
          guest: { firstName: "A", lastName: "B", email: "a@example.test" },
          clientReference: "ref",
        })
      ).clientReference,
    ).toBe("ref");
    expect(await real.getBooking({ clientReference: "ref" })).toBeNull();
    expect(incompleteAdapter.supplierId).toBe("broken");
  });
});
