import type { Database, Transaction } from "@hotel-booking/db";

/** A pool handle or the transaction that owns the current unit of work. */
export type DatabaseExecutor = Database | Transaction;
