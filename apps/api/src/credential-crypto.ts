import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { CredentialConfig } from "./config.js";

export const CREDENTIAL_ALGORITHM = "aes-256-gcm" as const;

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface CredentialKey {
  key: Buffer;
  keyVersion: number;
}

export interface EncryptedCredential {
  ciphertext: string;
  nonce: string;
  algorithm: typeof CREDENTIAL_ALGORITHM;
  keyVersion: number;
}

export interface EncryptedCredentialRecord {
  ciphertext: string;
  nonce: string;
  algorithm: string;
  keyVersion: number;
}

export function credentialAad(userId: string, provider: string): string {
  return `credential:${userId}:${provider}`;
}

function assertKey(key: CredentialKey): void {
  if (key.key.length !== KEY_BYTES) {
    throw new Error("Credential key must be 32 bytes");
  }
  if (!Number.isInteger(key.keyVersion) || key.keyVersion < 1) {
    throw new Error("Credential key version must be a positive integer");
  }
}

export function encryptCredential(
  plaintext: string,
  key: CredentialKey,
  aad: string,
): EncryptedCredential {
  assertKey(key);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(CREDENTIAL_ALGORITHM, key.key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: Buffer.concat([tag, encrypted]).toString("base64"),
    nonce: nonce.toString("base64"),
    algorithm: CREDENTIAL_ALGORITHM,
    keyVersion: key.keyVersion,
  };
}

export function decryptCredentialWithConfig(
  record: EncryptedCredentialRecord,
  config: CredentialConfig,
  aad: string,
): string {
  const key =
    record.keyVersion === config.keyVersion
      ? config.masterKey
      : config.previousMasterKeys[record.keyVersion];
  if (!key) {
    throw new Error("Unsupported credential key version");
  }
  return decryptCredential(record, { key, keyVersion: record.keyVersion }, aad);
}

export function decryptCredential(
  record: EncryptedCredentialRecord,
  key: CredentialKey,
  aad: string,
): string {
  assertKey(key);
  if (record.algorithm !== CREDENTIAL_ALGORITHM) {
    throw new Error("Unsupported credential algorithm");
  }
  if (record.keyVersion !== key.keyVersion) {
    throw new Error("Unsupported credential key version");
  }

  const payload = Buffer.from(record.ciphertext, "base64");
  const nonce = Buffer.from(record.nonce, "base64");
  if (payload.length <= TAG_BYTES || nonce.length !== NONCE_BYTES) {
    throw new Error("Invalid credential record");
  }

  const tag = payload.subarray(0, TAG_BYTES);
  const encrypted = payload.subarray(TAG_BYTES);
  const decipher = createDecipheriv(CREDENTIAL_ALGORITHM, key.key, nonce, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
