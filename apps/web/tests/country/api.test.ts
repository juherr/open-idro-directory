import { describe, expect, it, vi } from "vitest";

import { bindingApi } from "../../src/country/api.ts";
import { summaryResponse } from "./support.ts";

describe("bindingApi", () => {
  it("reads the API through the service binding, on a placeholder origin", async () => {
    const urls: string[] = [];
    const binding = {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        urls.push(new Request(input, init).url);
        return summaryResponse();
      }),
      connect: vi.fn(),
    } as unknown as Fetcher;

    const result = await bindingApi(binding).country("FR");

    expect(urls).toEqual(["https://api.binding.invalid/api/v1/countries/FR"]);
    expect(result.notModified).toBe(false);
  });
});
