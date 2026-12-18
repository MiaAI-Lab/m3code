import type { SpeechTranscriptionOptions } from "@t3tools/contracts";

import { encodePcm16Wav } from "./wav.ts";

export interface LocalSpeechEndpointConfig {
  readonly url: string;
  readonly model: string;
}

/** Parses and validates a local/LAN OpenAI-compatible or whisper.cpp STT endpoint URL. */
export function parseLocalSpeechEndpoint(
  rawUrl: string | undefined,
  rawModel: string | undefined,
): LocalSpeechEndpointConfig | null {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return {
    url: parsed.toString(),
    model: rawModel?.trim() || "whisper-1",
  };
}

const DEFAULT_LOCAL_SPEECH_TIMEOUT_MS = 30_000;
const MAX_LOCAL_SPEECH_RESPONSE_BYTES = 2 * 1024 * 1024;

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Local speech endpoint response exceeded ${maxBytes} bytes.`);
    }
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new Error(`Local speech endpoint response exceeded ${maxBytes} bytes.`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Local speech endpoint response exceeded ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

/**
 * Sends 16 kHz mono Float32 PCM as a WAV upload to a local OpenAI-compatible
 * (`/v1/audio/transcriptions`) or `whisper.cpp` (`/inference`) STT server.
 */
export async function transcribeWithLocalEndpoint(
  config: LocalSpeechEndpointConfig,
  pcm: Float32Array,
  options: SpeechTranscriptionOptions,
  signal?: AbortSignal,
  requestOptions?: { readonly timeoutMs?: number; readonly maxResponseBytes?: number },
): Promise<string> {
  const wav = encodePcm16Wav(pcm);
  const form = new FormData();
  form.set("file", new Blob([wav], { type: "audio/wav" }), "dictation.wav");
  form.set("model", config.model);
  form.set("response_format", "json");
  if (options.speechLanguage && options.speechLanguage !== "auto") {
    form.set("language", options.speechLanguage);
  }
  if (options.speechCustomWords.length > 0) {
    form.set("prompt", options.speechCustomWords.map(({ term }) => term).join(", "));
  }
  const timeoutSignal = AbortSignal.timeout(
    requestOptions?.timeoutMs ?? DEFAULT_LOCAL_SPEECH_TIMEOUT_MS,
  );
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetch(config.url, {
    method: "POST",
    body: form,
    redirect: "error",
    signal: requestSignal,
  });
  if (!response.ok) {
    throw new Error(`Local speech endpoint returned HTTP ${response.status}.`);
  }
  const raw = (
    await readBoundedResponseText(
      response,
      requestOptions?.maxResponseBytes ?? MAX_LOCAL_SPEECH_RESPONSE_BYTES,
    )
  ).trim();
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = JSON.parse(raw) as { text?: unknown };
    if (typeof body.text === "string") return body.text;
    throw new Error("Local speech endpoint JSON response did not include a text string.");
  }
  try {
    const parsed = JSON.parse(raw) as { text?: unknown };
    if (typeof parsed.text === "string") return parsed.text;
  } catch {
    // Plain-text response (e.g. whisper.cpp text mode)
  }
  return raw;
}
