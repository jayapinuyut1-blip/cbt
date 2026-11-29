/**
 * Client server-side bersama untuk panggilan AI (Buat Soal AI & Koreksi Essay AI).
 * Lapis 1: Multi-key Gemini API (PRIMARY -> BACKUP -> KEY_N -> POOL) dengan cooldown pintar.
 * Lapis 2: Fallback otomatis ke endpoint OpenAI-compatible (mis. 9Router di VPS pribadi).
 */

export const DEFAULT_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-flash-latest",
  "gemini-3.8-flash",
] as const;

export const DEFAULT_OPENAI_FALLBACK_MODELS = [
  "cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "nvidia",
  "free-fallback",
] as const;

export interface GeminiKeyEntry {
  label: string;
  key: string;
}

export interface OpenAiFallbackConfig {
  baseUrl: string;
  apiKey: string;
  models: string[];
}

export interface GeminiJsonCallOptions {
  prompt: string;
  responseSchema: Record<string, unknown>;
  temperature: number;
  maxOutputTokens: number;
  models?: readonly string[];
  wrapperArrayKeys?: string[];
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  /** Jeda tunggu dalam ms saat 429/503 (bisa disetel 0 di unit test) */
  retryDelayMs?: number;
}

export type GeminiJsonCallResult =
  | {
      ok: true;
      items: unknown[];
      model: string;
      keyLabel: string;
      keysAvailable: number;
    }
  | {
      ok: false;
      error: string;
      status: number;
      keysAvailable: number;
    };

const COOLDOWN_RATE_LIMIT_MS = 60_000;
const COOLDOWN_AUTH_ERROR_MS = 300_000;

const keyCooldownUntil = new Map<string, number>();

// Antrian FIFO concurrency server-side bersama untuk seluruh endpoint AI
let activeAiJobs = 0;
const waitQueue: Array<() => void> = [];

function acquireAiSlot(maxConcurrent: number): Promise<void> {
  if (activeAiJobs < maxConcurrent) {
    activeAiJobs++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeAiJobs++;
      resolve();
    });
  });
}

function releaseAiSlot() {
  activeAiJobs = Math.max(0, activeAiJobs - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export function resetGeminiKeyHealth() {
  keyCooldownUntil.clear();
}

/**
 * Membaca seluruh Gemini API key dari environment variables secara terurut & tanpa duplikat.
 */
export function getConfiguredGeminiApiKeys(
  env: Record<string, string | undefined> = process.env
): GeminiKeyEntry[] {
  const seen = new Set<string>();
  const entries: GeminiKeyEntry[] = [];

  const pushKey = (raw: string | undefined, label: string) => {
    const cleaned = (raw || "").trim();
    if (!cleaned || seen.has(cleaned)) return;
    seen.add(cleaned);
    entries.push({ label, key: cleaned });
  };

  pushKey(env.GEMINI_API_KEY, "PRIMARY");
  pushKey(env.GEMINI_API_KEY_BACKUP, "BACKUP");

  const numberedKeys = Object.keys(env)
    .map((name) => {
      const m = /^GEMINI_API_KEY_(\d+)$/.exec(name);
      return m ? { name, num: Number(m[1]) } : null;
    })
    .filter((item): item is { name: string; num: number } => item !== null)
    .sort((a, b) => a.num - b.num);

  for (const item of numberedKeys) {
    pushKey(env[item.name], `KEY_${item.num}`);
  }

  const poolRaw = (env.GEMINI_API_KEYS || "").trim();
  if (poolRaw) {
    const parts = poolRaw
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    parts.forEach((k, idx) => pushKey(k, `POOL_${idx + 1}`));
  }

  return entries;
}

/**
 * Membaca konfigurasi fallback endpoint OpenAI-compatible (mis. 9Router di VPS).
 */
export function getOpenAiFallbackConfig(
  env: Record<string, string | undefined> = process.env
): OpenAiFallbackConfig | null {
  const baseUrl = (env.OPENAI_FALLBACK_BASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const apiKey = (env.OPENAI_FALLBACK_API_KEY || "").trim();
  if (!baseUrl || !apiKey) return null;

  const rawModels = (env.OPENAI_FALLBACK_MODELS || "").trim();
  const models = rawModels
    ? rawModels
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [...DEFAULT_OPENAI_FALLBACK_MODELS];

  return {
    baseUrl,
    apiKey,
    models: models.length > 0 ? models : [...DEFAULT_OPENAI_FALLBACK_MODELS],
  };
}

export function hasAnyAiProviderConfigured(
  env: Record<string, string | undefined> = process.env
): boolean {
  return (
    getConfiguredGeminiApiKeys(env).length > 0 ||
    getOpenAiFallbackConfig(env) !== null
  );
}

/**
 * Mengurutkan API key: key yang sehat di depan, key yang sedang cooldown di belakang.
 */
export function orderGeminiKeysByHealth(
  keys: GeminiKeyEntry[],
  now = Date.now()
): GeminiKeyEntry[] {
  const healthy: GeminiKeyEntry[] = [];
  const cooling: Array<{ entry: GeminiKeyEntry; until: number }> = [];

  for (const entry of keys) {
    const until = keyCooldownUntil.get(entry.key) || 0;
    if (until > now) {
      cooling.push({ entry, until });
    } else {
      if (until > 0) keyCooldownUntil.delete(entry.key);
      healthy.push(entry);
    }
  }

  cooling.sort((a, b) => a.until - b.until);
  return [...healthy, ...cooling.map((c) => c.entry)];
}

export function tryParseGeminiJsonArray(
  rawText: string,
  wrapperKeys: string[] = ["questions", "results"]
): unknown[] | null {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const candidates = [cleaned];
  const firstBracket = cleaned.indexOf("[");
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(cleaned.slice(firstBracket, lastBracket + 1));
  }

  for (const text of candidates) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        for (const wk of wrapperKeys) {
          if (Array.isArray(record[wk])) {
            return record[wk] as unknown[];
          }
        }
      }
    } catch {
      // Lanjut kandidat berikutnya
    }
  }
  return null;
}

function sanitizeErrorSnippet(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/AQ\.[0-9A-Za-z._-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .slice(0, 160);
}

/**
 * Memanggil Gemini API dengan failover antar-key backup, lalu otomatis lanjut ke
 * fallback OpenAI-compatible (9Router VPS) apabila seluruh key Gemini gagal/kosong.
 */
export async function callGeminiJsonArray(
  options: GeminiJsonCallOptions
): Promise<GeminiJsonCallResult> {
  const {
    prompt,
    responseSchema,
    temperature,
    maxOutputTokens,
    models = DEFAULT_GEMINI_MODELS,
    wrapperArrayKeys = ["questions", "results"],
    env = process.env,
    fetchImpl = fetch,
    retryDelayMs = 500,
  } = options;

  const configuredKeys = getConfiguredGeminiApiKeys(env);
  const openAiFallback = getOpenAiFallbackConfig(env);
  const totalProviders = configuredKeys.length + (openAiFallback ? 1 : 0);

  if (totalProviders === 0) {
    return {
      ok: false,
      status: 400,
      keysAvailable: 0,
      error:
        "GEMINI_API_KEY (atau OPENAI_FALLBACK_BASE_URL) belum disetel di server. Gunakan opsi 'Mode Prompt Gratis' atau hubungi Admin.",
    };
  }

  const orderedKeys = orderGeminiKeysByHealth(configuredKeys);
  const maxConcurrent = Math.min(4, Math.max(2, totalProviders));

  await acquireAiSlot(maxConcurrent);

  let lastError = "Gagal menghubungi penyedia AI.";
  let parsedArray: unknown[] | null = null;
  let successModel = "";
  let successKeyLabel = "";

  try {
    // Lapis 1: Coba seluruh key Gemini yang tersedia
    for (let keyIdx = 0; keyIdx < orderedKeys.length; keyIdx++) {
      const keyEntry = orderedKeys[keyIdx];
      const hasRemainingProvider =
        keyIdx < orderedKeys.length - 1 || Boolean(openAiFallback);

      for (const model of models) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          keyEntry.key
        )}`;

        let resp: Response;
        try {
          resp = await fetchImpl(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature,
                maxOutputTokens,
                responseMimeType: "application/json",
                responseSchema,
              },
            }),
          });
        } catch (networkErr) {
          lastError = `Koneksi ke Gemini (${model}, ${keyEntry.label}) gagal: ${
            networkErr instanceof Error ? networkErr.message : "network error"
          }`;
          continue;
        }

        if (!resp.ok) {
          const errText = await resp.text().catch(() => "");
          lastError = `Gemini (${model}, ${keyEntry.label}) error ${resp.status}: ${sanitizeErrorSnippet(errText)}`;

          if (resp.status === 401 || resp.status === 403) {
            keyCooldownUntil.set(
              keyEntry.key,
              Date.now() + COOLDOWN_AUTH_ERROR_MS
            );
            break;
          }

          if (resp.status === 429) {
            keyCooldownUntil.set(
              keyEntry.key,
              Date.now() + COOLDOWN_RATE_LIMIT_MS
            );
            if (hasRemainingProvider) {
              break;
            }
            if (retryDelayMs > 0) {
              await new Promise((r) => setTimeout(r, retryDelayMs));
            }
            continue;
          }

          if (resp.status === 503 && retryDelayMs > 0) {
            await new Promise((r) => setTimeout(r, retryDelayMs));
          }
          continue;
        }

        const data = await resp.json();
        const parts: Array<{ thought?: boolean; text?: string }> =
          data?.candidates?.[0]?.content?.parts || [];

        const rawText = parts
          .filter((p) => !p.thought && typeof p.text === "string")
          .map((p) => p.text)
          .join("")
          .trim();

        if (!rawText) {
          lastError = `Gemini (${model}, ${keyEntry.label}) mengembalikan respon kosong.`;
          continue;
        }

        const arr = tryParseGeminiJsonArray(rawText, wrapperArrayKeys);
        if (arr && arr.length > 0) {
          parsedArray = arr;
          successModel = model;
          successKeyLabel = keyEntry.label;
          break;
        }

        lastError = `Format JSON dari ${model} (${keyEntry.label}) tidak lengkap (finishReason: ${
          data?.candidates?.[0]?.finishReason || "unknown"
        }).`;
      }

      if (parsedArray) break;
    }

    // Lapis 2: Fallback ke endpoint OpenAI-compatible (mis. 9Router di VPS)
    if (!parsedArray && openAiFallback) {
      const schemaInstruction = `\n\nPENTING: Kembalikan HANYA JSON array murni tanpa teks pengantar dan tanpa markdown fence, mengikuti skema JSON berikut:\n${JSON.stringify(
        responseSchema
      )}`;

      for (const fallbackModel of openAiFallback.models) {
        const endpoint = `${openAiFallback.baseUrl}/chat/completions`;
        let resp: Response;
        try {
          resp = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${openAiFallback.apiKey}`,
            },
            body: JSON.stringify({
              model: fallbackModel,
              stream: false,
              temperature,
              max_tokens: Math.min(8192, maxOutputTokens),
              messages: [
                {
                  role: "system",
                  content:
                    "Anda adalah asisten AI ujian sekolah yang HANYA mengembalikan JSON array valid sesuai skema yang diminta.",
                },
                {
                  role: "user",
                  content: prompt + schemaInstruction,
                },
              ],
            }),
          });
        } catch (networkErr) {
          lastError = `Koneksi ke 9Router/Fallback (${fallbackModel}) gagal: ${
            networkErr instanceof Error ? networkErr.message : "network error"
          }`;
          continue;
        }

        if (!resp.ok) {
          const errText = await resp.text().catch(() => "");
          lastError = `9Router/Fallback (${fallbackModel}) error ${resp.status}: ${sanitizeErrorSnippet(errText)}`;
          if (resp.status === 401 || resp.status === 403) break;
          continue;
        }

        const data = await resp.json();
        const rawText = String(
          data?.choices?.[0]?.message?.content || ""
        ).trim();

        if (!rawText) {
          lastError = `9Router/Fallback (${fallbackModel}) mengembalikan respon kosong.`;
          continue;
        }

        const arr = tryParseGeminiJsonArray(rawText, wrapperArrayKeys);
        if (arr && arr.length > 0) {
          parsedArray = arr;
          successModel = fallbackModel;
          successKeyLabel = "OPENAI_FALLBACK";
          break;
        }

        lastError = `Format JSON dari 9Router/Fallback (${fallbackModel}) tidak lengkap.`;
      }
    }
  } finally {
    releaseAiSlot();
  }

  if (!parsedArray) {
    return {
      ok: false,
      status: 502,
      keysAvailable: totalProviders,
      error: lastError,
    };
  }

  return {
    ok: true,
    items: parsedArray,
    model: successModel,
    keyLabel: successKeyLabel,
    keysAvailable: totalProviders,
  };
}
