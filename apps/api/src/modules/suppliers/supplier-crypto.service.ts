import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SupplierEnvironment } from "@hotel-booking/contracts";
import {
  parseSupplierCredentialKeyring,
  type SupplierCredentialKeyring,
} from "../../config/supplier-credential-keys";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export type EncryptedSupplierCredential = {
  keyId: string;
  iv: string;
  ciphertext: string;
  authTag: string;
};

/** Additional authenticated data binds a credential row to its supplier, environment and name. */
export function supplierCredentialAad(input: {
  supplierId: string;
  environment: SupplierEnvironment;
  name: string;
}): string {
  return `supplier-credential:v1:${input.supplierId}:${input.environment}:${input.name}`;
}

/**
 * AES-256-GCM encryption for supplier credentials. Encryption uses the active key id; decryption
 * accepts any key id still present in the keyring so keys can be rotated without a deploy outage.
 * Plaintext and key bytes never appear in errors or logs.
 */
@Injectable()
export class SupplierCredentialCipher {
  private readonly keyring: SupplierCredentialKeyring;

  constructor(config: ConfigService) {
    this.keyring = parseSupplierCredentialKeyring({
      raw: config.get<unknown>("suppliers.credentialKeys"),
      activeKeyId: config.get<unknown>("suppliers.activeCredentialKeyId"),
      nodeEnv: config.get<string>("nodeEnv") ?? "development",
    });
  }

  get activeKeyId(): string {
    return this.keyring.activeKeyId;
  }

  encrypt(plaintext: string, aad: string): EncryptedSupplierCredential {
    const key = this.keyring.keys.get(this.keyring.activeKeyId);
    if (!key) {
      throw new Error("Supplier credential encryption is not configured.");
    }
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return {
      keyId: this.keyring.activeKeyId,
      iv: iv.toString("base64"),
      ciphertext: ciphertext.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
    };
  }

  decrypt(encrypted: EncryptedSupplierCredential, aad: string): string {
    const key = this.keyring.keys.get(encrypted.keyId);
    if (!key) {
      throw new Error("Supplier credential could not be decrypted.");
    }
    try {
      const iv = Buffer.from(encrypted.iv, "base64");
      const authTag = Buffer.from(encrypted.authTag, "base64");
      if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
        throw new Error("invalid envelope");
      }
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
      decipher.setAAD(Buffer.from(aad, "utf8"));
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(encrypted.ciphertext, "base64")),
        decipher.final(),
      ]);
      return plaintext.toString("utf8");
    } catch {
      throw new Error("Supplier credential could not be decrypted.");
    }
  }

  /** Used by live-mode guards and health checks without ever returning plaintext. */
  canDecrypt(encrypted: EncryptedSupplierCredential, aad: string): boolean {
    try {
      this.decrypt(encrypted, aad);
      return true;
    } catch {
      return false;
    }
  }
}
