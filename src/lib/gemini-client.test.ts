import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  callGeminiJsonArray,
  getConfiguredGeminiApiKeys,
  getOpenAiFallbackConfig,
  hasAnyAiProviderConfigured,
  orderGeminiKeysByHealth,
  resetGeminiKeyHealth,
  tryParseGeminiJsonArray,
} from "./gemini-client";

describe("getConfiguredGeminiApiKeys", () => {
  it("mengumpulkan PRIMARY, BACKUP, KEY_N berurutan numerik, dan GEMINI_API_KEYS tanpa duplikat", () => {
    const keys = getConfiguredGeminiApiKeys({
      GEMINI_API_KEY: "key-main",
      GEMINI_API_KEY_BACKUP: "key-backup",
      GEMINI_API_KEY_10: "key-ten",
      GEMINI_API_KEY_2: "key-two",
      GEMINI_API_KEYS: "key-main, key-pool-a; key-pool-b\nkey-two",
    });

    expect(keys).toEqual([
      { label: "PRIMARY", key: "key-main" },
      { label: "BACKUP", key: "key-backup" },
      { label: "KEY_2", key: "key-two" },
      { label: "KEY_10", key: "key-ten" },
      { label: "POOL_2", key: "key-pool-a" },
      { label: "POOL_3", key: "key-pool-b" },
    ]);
  });

  it("mengembalikan array kosong jika tidak ada env key terisi", () => {
    expect(getConfiguredGeminiApiKeys({})).toEqual([]);
    expect(hasAnyAiProviderConfigured({})).toBe(false);
  });

  it("membaca konfigurasi OpenAI-compatible fallback (9Router) dengan benar", () => {
    const cfg = getOpenAiFallbackConfig({
      OPENAI_FALLBACK_BASE_URL: "https://router.bogani.biz.id/v1/",
      OPENAI_FALLBACK_API_KEY: "sk-test-router-key",
      OPENAI_FALLBACK_MODELS: "model-a, model-b",
    });
    expect(cfg).toEqual({
      baseUrl: "https://router.bogani.biz.id/v1",
      apiKey: "sk-test-router-key",
      models: ["model-a", "model-b"],
    });
    expect(
      hasAnyAiProviderConfigured({
        OPENAI_FALLBACK_BASE_URL: "https://router.bogani.biz.id/v1",
        OPENAI_FALLBACK_API_KEY: "sk-test-router-key",
      })
    ).toBe(true);
  });
});

describe("tryParseGeminiJsonArray", () => {
  it("mem-parsing array JSON dalam code fence markdown maupun object wrapper", () => {
    expect(tryParseGeminiJsonArray('```json\n[{"id":1}]\n```')).toEqual([
      { id: 1 },
    ]);
    expect(tryParseGeminiJsonArray('{"questions":[{"tipe":"pg"}]}')).toEqual([
      { tipe: "pg" },
    ]);
  });
});

describe("callGeminiJsonArray failover", () => {
  beforeEach(() => {
    resetGeminiKeyHealth();
  });

  it("otomatis failover ke GEMINI_API_KEY_BACKUP saat key utama kena 429 dan melewati key utama pada request berikutnya", async () => {
    const calledUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("key=key-primary")) {
        return new Response("RESOURCE_EXHAUSTED quota exceeded", {
          status: 429,
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify([{ answerId: 1, score: 4 }]) }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const env = {
      GEMINI_API_KEY: "key-primary",
      GEMINI_API_KEY_BACKUP: "key-backup",
    };

    const res1 = await callGeminiJsonArray({
      prompt: "test",
      responseSchema: {},
      temperature: 0.2,
      maxOutputTokens: 1024,
      models: ["gemini-test-model"],
      env,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });

    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.keyLabel).toBe("BACKUP");
      expect(res1.keysAvailable).toBe(2);
      expect(res1.items).toEqual([{ answerId: 1, score: 4 }]);
    }

    const ordered = orderGeminiKeysByHealth(getConfiguredGeminiApiKeys(env));
    expect(ordered[0].label).toBe("BACKUP");

    calledUrls.length = 0;
    const res2 = await callGeminiJsonArray({
      prompt: "test 2",
      responseSchema: {},
      temperature: 0.2,
      maxOutputTokens: 1024,
      models: ["gemini-test-model"],
      env,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    expect(res2.ok).toBe(true);
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("key=key-backup");
  });

  it("otomatis lanjut ke OpenAI-compatible 9Router fallback dengan stream=false saat seluruh Gemini key kena 429", async () => {
    let routerBody: Record<string, unknown> | null = null;
    const mockFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("generativelanguage.googleapis.com")) {
          return new Response("quota exceeded", { status: 429 });
        }
        routerBody = JSON.parse(String(init?.body || "{}"));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify([
                    { tipe: "essay", teks: "Jelaskan OSI layer.", bobot: 5 },
                  ]),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
    ) as unknown as typeof fetch;

    const res = await callGeminiJsonArray({
      prompt: "Buat 1 soal",
      responseSchema: { type: "ARRAY" },
      temperature: 0.5,
      maxOutputTokens: 2048,
      models: ["gemini-test"],
      env: {
        GEMINI_API_KEY: "key-limit",
        OPENAI_FALLBACK_BASE_URL: "https://router.bogani.biz.id/v1",
        OPENAI_FALLBACK_API_KEY: "sk-router-secret-1234567890",
        OPENAI_FALLBACK_MODELS: "cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      },
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.keyLabel).toBe("OPENAI_FALLBACK");
      expect(res.model).toBe("cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast");
      expect(res.items).toHaveLength(1);
    }
    expect(routerBody).not.toBeNull();
    expect(routerBody?.["stream"]).toBe(false);
  });

  it("menyamarkan potongan API key AIza..., AQ...., maupun sk-... di pesan error", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        "Invalid key sk-secretRouterKey1234567890 or AIzaSySecret1234567890",
        { status: 403 }
      );
    }) as unknown as typeof fetch;

    const res = await callGeminiJsonArray({
      prompt: "test",
      responseSchema: {},
      temperature: 0.2,
      maxOutputTokens: 1024,
      models: ["m1", "m2"],
      env: {
        GEMINI_API_KEY: "key-a",
        OPENAI_FALLBACK_BASE_URL: "https://router.bogani.biz.id/v1",
        OPENAI_FALLBACK_API_KEY: "sk-secretRouterKey1234567890",
      },
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).not.toContain("sk-secretRouterKey");
      expect(res.error).not.toContain("AIzaSySecret");
      expect(res.error).toContain("[REDACTED_KEY]");
    }
  });
});
