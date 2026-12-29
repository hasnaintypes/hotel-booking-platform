import { analyticsSnapshots } from "./analytics-snapshots.js";
import { auditLog } from "./audit-log.js";
import { authTokens } from "./auth-tokens.js";
import { bookingEvents } from "./booking-events.js";
import { bookings } from "./bookings.js";
import { credentials } from "./credentials.js";
import { currencies } from "./currencies.js";
import { emailSuppressions } from "./email-suppressions.js";
import { exchangeRates } from "./exchange-rates.js";
import { featureFlags } from "./feature-flags.js";
import { fxRateSnapshots } from "./fx-rate-snapshots.js";
import { facilities, hotelFacilities } from "./facilities.js";
import { hotelImages } from "./hotel-images.js";
import { hotelHotelTypes, hotelTypes } from "./hotel-types.js";
import { hotels } from "./hotels.js";
import { idempotencyKeys } from "./idempotency-keys.js";
import { inboxEvents } from "./inbox-events.js";
import { ledgerEntries } from "./ledger-entries.js";
import { memberships } from "./memberships.js";
import { notificationDeliveries } from "./notification-deliveries.js";
import { notificationPreferences } from "./notification-preferences.js";
import { oauthAccounts } from "./oauth-accounts.js";
import { offers } from "./offers.js";
import { organisationRoles, organisations, rolePermissions } from "./organisations.js";
import { outboxEvents } from "./outbox-events.js";
import { payments } from "./payments.js";
import { pricingRules } from "./pricing-rules.js";
import { privacyRequests } from "./privacy-requests.js";
import { rateLimitHits } from "./rate-limit-hits.js";
import { reconciliationDiscrepancies } from "./reconciliation-discrepancies.js";
import { reviews } from "./reviews.js";
import { sessions } from "./sessions.js";
import { supplierEffects } from "./supplier-effects.js";
import { supplierConfigs, supplierCredentials, suppliers } from "./suppliers.js";
import { users } from "./users.js";

export { users };
export type { NewUser, User } from "./users.js";

export { sessions };
export type { NewSession, Session } from "./sessions.js";

export { authTokens };
export type { AuthToken, NewAuthToken } from "./auth-tokens.js";

export { credentials };
export type { Credential, NewCredential } from "./credentials.js";

export { currencies };
export type { Currency, NewCurrency } from "./currencies.js";

export { exchangeRates };
export type { ExchangeRate, NewExchangeRate } from "./exchange-rates.js";

export { fxRateSnapshots };
export type { FxRateSnapshot, NewFxRateSnapshot } from "./fx-rate-snapshots.js";

export { oauthAccounts };
export type { NewOAuthAccount, OAuthAccount } from "./oauth-accounts.js";

export { hotels };
export type { Hotel, NewHotel } from "./hotels.js";

export { organisationRoles, organisations, rolePermissions };
export type {
  NewOrganisation,
  NewOrganisationRole,
  NewRolePermission,
  Organisation,
  OrganisationRole,
  RolePermission,
} from "./organisations.js";

export { organisationStatus } from "./organisations.js";

export { memberships };
export type { Membership, NewMembership } from "./memberships.js";

export { hotelImages };
export type { HotelImage, NewHotelImage } from "./hotel-images.js";

export { facilities, hotelFacilities };
export type { Facility, HotelFacility, NewFacility, NewHotelFacility } from "./facilities.js";

export { hotelHotelTypes, hotelTypes };
export type {
  HotelHotelType,
  HotelTypeRow,
  NewHotelHotelType,
  NewHotelTypeRow,
} from "./hotel-types.js";

export { bookings };
export type { Booking, NewBooking } from "./bookings.js";

export { offers };
export type { NewOffer, Offer } from "./offers.js";

export { payments };
export type { NewPayment, Payment } from "./payments.js";

export { ledgerEntries };
export type { LedgerEntry, NewLedgerEntry } from "./ledger-entries.js";

export { bookingEvents };
export type { BookingEvent, NewBookingEvent } from "./booking-events.js";

export { auditLog };
export type { AuditLog, NewAuditLog } from "./audit-log.js";

export { analyticsSnapshots };
export type {
  AnalyticsDestinationTotal,
  AnalyticsHotelTypeTotal,
  AnalyticsPaymentBreakdown,
  AnalyticsSnapshot,
  AnalyticsStatusBreakdown,
  NewAnalyticsSnapshot,
} from "./analytics-snapshots.js";

export { reviews };
export type { NewReview, Review } from "./reviews.js";

export { outboxEvents };
export type { NewOutboxEvent, OutboxEvent } from "./outbox-events.js";

export { inboxEvents };
export type { InboxEvent, NewInboxEvent } from "./inbox-events.js";

export { notificationDeliveries };
export type { NewNotificationDelivery, NotificationDelivery } from "./notification-deliveries.js";

export { notificationPreferences };
export type {
  NewNotificationPreference,
  NotificationPreference,
} from "./notification-preferences.js";

export { emailSuppressions };
export type { EmailSuppression, NewEmailSuppression } from "./email-suppressions.js";

export { idempotencyKeys };
export type { IdempotencyKey, NewIdempotencyKey } from "./idempotency-keys.js";

export { rateLimitHits };
export type { NewRateLimitHit, RateLimitHit } from "./rate-limit-hits.js";

export { privacyRequests };
export type { NewPrivacyRequest, PrivacyRequest } from "./privacy-requests.js";

export { reconciliationDiscrepancies };
export type {
  NewReconciliationDiscrepancy,
  ReconciliationDiscrepancy,
} from "./reconciliation-discrepancies.js";

export { featureFlags };
export type { FeatureFlag, NewFeatureFlag } from "./feature-flags.js";

export { supplierConfigs, supplierCredentials, suppliers };
export type {
  NewSupplier,
  NewSupplierConfig,
  NewSupplierCredential,
  Supplier,
  SupplierConfig,
  SupplierCredential,
} from "./suppliers.js";

export { supplierEffects };
export type { NewSupplierEffect, SupplierEffect } from "./supplier-effects.js";

export { pricingRules };
export type { NewPricingRule, PricingRuleRow } from "./pricing-rules.js";

export {
  bookingStatus,
  hotelSource,
  hotelStatus,
  inventorySource,
  ledgerEntryType,
  paymentStatus,
  userRole,
  userStatus,
} from "./enums.js";
export type {
  BookingStatus,
  HotelSource,
  HotelStatus,
  InventorySource,
  LedgerEntryType,
  PaymentStatus,
  UserRole,
  UserStatus,
} from "./enums.js";

export const schema = {
  users,
  sessions,
  authTokens,
  credentials,
  oauthAccounts,
  currencies,
  exchangeRates,
  fxRateSnapshots,
  hotels,
  hotelImages,
  organisations,
  organisationRoles,
  rolePermissions,
  memberships,
  facilities,
  hotelFacilities,
  hotelTypes,
  hotelHotelTypes,
  offers,
  bookings,
  payments,
  ledgerEntries,
  bookingEvents,
  auditLog,
  analyticsSnapshots,
  reviews,
  outboxEvents,
  inboxEvents,
  notificationDeliveries,
  notificationPreferences,
  emailSuppressions,
  idempotencyKeys,
  reconciliationDiscrepancies,
  rateLimitHits,
  privacyRequests,
  featureFlags,
  supplierConfigs,
  supplierCredentials,
  suppliers,
  supplierEffects,
  pricingRules,
};
