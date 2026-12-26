import { Injectable } from "@nestjs/common";
import type { SupplierEnvironment } from "@hotel-booking/contracts";
import { SuppliersRepository } from "../../database/repositories/supplier.repository";
import { supplierCredentialAad, SupplierCredentialCipher } from "./supplier-crypto.service";

export type ActiveCredentialInspection = {
  count: number;
  allDecryptable: boolean;
};

/**
 * The only admin-adjacent component that touches encrypted credential envelopes. It exposes a
 * metadata-safe inspection for live-mode guards and a decrypted map only to the adapter factory
 * boundary; no admin response ever receives plaintext or ciphertext.
 */
@Injectable()
export class SupplierCredentialVault {
  constructor(
    private readonly repository: SuppliersRepository,
    private readonly cipher: SupplierCredentialCipher,
  ) {}

  async inspectActive(
    supplierId: string,
    environment: SupplierEnvironment,
  ): Promise<ActiveCredentialInspection> {
    const rows = await this.repository.findActiveCredentials(supplierId, environment);
    return this.inspectRows(rows, supplierId, environment);
  }

  /** Inspect already-loaded active credential rows, used inside a locked configuration update. */
  inspectRows(
    rows: ReadonlyArray<{
      name: string;
      keyId: string;
      iv: string;
      ciphertext: string;
      authTag: string;
    }>,
    supplierId: string,
    environment: SupplierEnvironment,
  ): ActiveCredentialInspection {
    let allDecryptable = true;
    for (const row of rows) {
      const aad = supplierCredentialAad({
        supplierId,
        environment,
        name: row.name,
      });
      if (
        !this.cipher.canDecrypt(
          {
            keyId: row.keyId,
            iv: row.iv,
            ciphertext: row.ciphertext,
            authTag: row.authTag,
          },
          aad,
        )
      ) {
        allDecryptable = false;
      }
    }
    return { count: rows.length, allDecryptable };
  }

  async decryptActive(
    supplierId: string,
    environment: SupplierEnvironment,
  ): Promise<Record<string, string>> {
    const rows = await this.repository.findActiveCredentials(supplierId, environment);
    const values: Record<string, string> = {};
    for (const row of rows) {
      const aad = supplierCredentialAad({
        supplierId,
        environment,
        name: row.name,
      });
      values[row.name] = this.cipher.decrypt(
        {
          keyId: row.keyId,
          iv: row.iv,
          ciphertext: row.ciphertext,
          authTag: row.authTag,
        },
        aad,
      );
    }
    return values;
  }
}
