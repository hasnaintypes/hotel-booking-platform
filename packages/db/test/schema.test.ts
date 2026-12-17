import { describe, expect, expectTypeOf, it } from "vitest";
import {
  authTokens,
  bookingEvents,
  bookings,
  credentials,
  currencies,
  exchangeRates,
  facilities,
  fxRateSnapshots,
  hotelFacilities,
  hotelHotelTypes,
  hotelImages,
  hotels,
  hotelTypes,
  idempotencyKeys,
  inboxEvents,
  ledgerEntries,
  memberships,
  oauthAccounts,
  offers,
  organisationRoles,
  organisations,
  outboxEvents,
  payments,
  privacyRequests,
  rateLimitHits,
  reconciliationDiscrepancies,
  reviews,
  rolePermissions,
  sessions,
  users,
  type NewUser,
  type User,
} from "../src/index";

describe("schema types", () => {
  it("infers the users row and insert types", () => {
    expect(users).toBeDefined();
    expectTypeOf<User>().toMatchTypeOf<{
      id: string;
      email: string;
      role: "user" | "admin";
      status: "active" | "suspended";
      createdAt: Date;
      updatedAt: Date;
    }>();
    expectTypeOf<NewUser>().toMatchTypeOf<{ email: string }>();
    expectTypeOf<NewUser["id"]>().toEqualTypeOf<string | undefined>();
  });

  it("exposes every schema-v1 table", () => {
    expect([
      users,
      credentials,
      oauthAccounts,
      hotels,
      hotelImages,
      facilities,
      hotelFacilities,
      hotelHotelTypes,
      hotelTypes,
      organisations,
      organisationRoles,
      rolePermissions,
      memberships,
      currencies,
      exchangeRates,
      fxRateSnapshots,
      offers,
      bookings,
      payments,
      ledgerEntries,
      bookingEvents,
      reviews,
      outboxEvents,
      inboxEvents,
      idempotencyKeys,
      reconciliationDiscrepancies,
      sessions,
      authTokens,
      rateLimitHits,
      privacyRequests,
    ]).toHaveLength(30);
  });
});
