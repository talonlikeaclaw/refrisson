import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CredentialConfig } from "./config.js";
import {
  type CredentialKey,
  credentialAad,
  decryptCredential,
  decryptCredentialWithConfig,
  encryptCredential,
} from "./credential-crypto.js";

function makeKey(keyVersion = 1): CredentialKey {
  return { key: randomBytes(32), keyVersion };
}

const secret = "provider-secret-key-1234";
const aad = credentialAad("user-a", "test-provider");

describe("credential encryption", () => {
  it("encrypts and decrypts a credential with AES-256-GCM", () => {
    const key = makeKey();
    const encrypted = encryptCredential(secret, key, aad);

    expect(encrypted.algorithm).toBe("aes-256-gcm");
    expect(encrypted.keyVersion).toBe(1);
    expect(encrypted.ciphertext).not.toContain(secret);
    expect(encrypted.nonce).not.toContain(secret);
    expect(decryptCredential(encrypted, key, aad)).toBe(secret);
  });

  it("uses a fresh nonce and ciphertext for each encryption", () => {
    const key = makeKey();
    const first = encryptCredential(secret, key, aad);
    const second = encryptCredential(secret, key, aad);

    expect(first.nonce).not.toBe(second.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(decryptCredential(first, key, aad)).toBe(secret);
    expect(decryptCredential(second, key, aad)).toBe(secret);
  });

  it("rejects a changed ciphertext, nonce, AAD, key, or key version", () => {
    const key = makeKey();
    const encrypted = encryptCredential(secret, key, aad);
    const ciphertextBytes = Buffer.from(encrypted.ciphertext, "base64");
    const lastIndex = ciphertextBytes.length - 1;
    ciphertextBytes[lastIndex] = (ciphertextBytes[lastIndex] ?? 0) ^ 0xff;
    const nonceBytes = Buffer.from(encrypted.nonce, "base64");
    nonceBytes[0] = (nonceBytes[0] ?? 0) ^ 0xff;

    expect(() =>
      decryptCredential({ ...encrypted, ciphertext: ciphertextBytes.toString("base64") }, key, aad),
    ).toThrow();
    expect(() =>
      decryptCredential({ ...encrypted, nonce: nonceBytes.toString("base64") }, key, aad),
    ).toThrow();
    expect(() =>
      decryptCredential(encrypted, key, credentialAad("user-b", "test-provider")),
    ).toThrow();
    expect(() => decryptCredential(encrypted, makeKey(), aad)).toThrow();
    expect(() => decryptCredential({ ...encrypted, keyVersion: 2 }, makeKey(2), aad)).toThrow();
    expect(() => decryptCredential({ ...encrypted, algorithm: "aes-256-cbc" }, key, aad)).toThrow();
  });

  it("selects the key by stored version and rejects an unknown version", () => {
    const oldKey = makeKey(1);
    const currentKey = makeKey(2);
    const config: CredentialConfig = {
      masterKey: currentKey.key,
      keyVersion: currentKey.keyVersion,
      previousMasterKeys: { 1: oldKey.key },
      providerBaseUrls: {},
      defaultProvider: "test-provider",
      defaultModel: "test-model",
    };
    const older = encryptCredential(secret, oldKey, aad);
    const current = encryptCredential(secret, currentKey, aad);

    expect(decryptCredentialWithConfig(older, config, aad)).toBe(secret);
    expect(decryptCredentialWithConfig(current, config, aad)).toBe(secret);
    expect(() =>
      decryptCredentialWithConfig(older, { ...config, previousMasterKeys: {} }, aad),
    ).toThrow("Unsupported credential key version");
    expect(() => decryptCredentialWithConfig({ ...older, keyVersion: 3 }, config, aad)).toThrow(
      "Unsupported credential key version",
    );
  });

  it("rejects invalid keys and malformed records", () => {
    const key = makeKey();
    expect(() => encryptCredential(secret, { key: randomBytes(16), keyVersion: 1 }, aad)).toThrow(
      "Credential key must be 32 bytes",
    );
    expect(() => encryptCredential(secret, { key: randomBytes(32), keyVersion: 0 }, aad)).toThrow(
      "Credential key version must be a positive integer",
    );
    expect(() =>
      decryptCredential(
        { ciphertext: "AA==", nonce: "AA==", algorithm: "aes-256-gcm", keyVersion: 1 },
        key,
        aad,
      ),
    ).toThrow("Invalid credential record");
  });
});
