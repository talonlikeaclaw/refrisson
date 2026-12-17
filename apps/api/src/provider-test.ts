export type ProviderTestFailureCode =
  "PROVIDER_NOT_CONFIGURED" | "INVALID_CREDENTIAL" | "PROVIDER_UNAVAILABLE";

export class ProviderTestError extends Error {
  readonly code: ProviderTestFailureCode;

  constructor(code: ProviderTestFailureCode, message: string) {
    super(message);
    this.name = "ProviderTestError";
    this.code = code;
  }
}

export interface ProviderTestInput {
  provider: string;
  apiKey: string;
  signal?: AbortSignal;
}

export type ProviderTester = (input: ProviderTestInput) => Promise<void>;

const PROVIDER_TEST_TIMEOUT_MS = 10_000;
const BUILT_IN_TEST_BASE_URLS: Record<string, string> = {
  "opencode-go": "https://opencode.ai/inference/go/openai/v1",
};

export function createProviderTester(providerBaseUrls: Record<string, string>): ProviderTester {
  return async ({ provider, apiKey, signal }) => {
    const baseUrl = providerBaseUrls[provider] ?? BUILT_IN_TEST_BASE_URLS[provider];
    if (!baseUrl) {
      throw new ProviderTestError("PROVIDER_NOT_CONFIGURED", "Provider test is not configured");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROVIDER_TEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    try {
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/models`, {
          method: "GET",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${apiKey}`,
          },
          redirect: "error",
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted && !signal?.aborted) {
          throw new ProviderTestError("PROVIDER_UNAVAILABLE", "Provider test timed out");
        }
        throw new ProviderTestError("PROVIDER_UNAVAILABLE", "Provider could not be reached");
      }

      if (response.body) {
        await response.body.cancel().catch(() => undefined);
      }
      if (response.status === 401 || response.status === 403) {
        throw new ProviderTestError("INVALID_CREDENTIAL", "The provider rejected the credential");
      }
      if (!response.ok) {
        throw new ProviderTestError(
          "PROVIDER_UNAVAILABLE",
          `Provider test failed with HTTP ${response.status}`,
        );
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  };
}
