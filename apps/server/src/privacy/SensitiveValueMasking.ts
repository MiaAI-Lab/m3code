import type { InferenceApiProtocol, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

export type MaskingProvider = "anthropic" | "openai";

export interface MaskingSession {
  readonly token: string;
  readonly threadId: ThreadId;
  readonly provider: MaskingProvider;
  readonly upstreamOrigin: string;
  readonly baseUrl: string;
}

export interface IssueMaskingSessionInput {
  readonly threadId: ThreadId;
  readonly provider: MaskingProvider;
  readonly upstreamOrigin: string;
  readonly origin: string;
  readonly knownValues?: ReadonlyArray<string>;
}

export interface SensitiveMaskingShape {
  readonly issue: (input: IssueMaskingSessionInput) => Effect.Effect<{
    readonly token: string;
    readonly baseUrl: string;
  }>;
  readonly resolve: (token: string) => Effect.Effect<MaskingSession | undefined>;
  readonly maskJson: (session: MaskingSession, raw: Uint8Array) => Uint8Array;
  readonly restoreBody: (session: MaskingSession, raw: Uint8Array) => Uint8Array;
  readonly restoreStream: (
    session: MaskingSession,
    protocol: InferenceApiProtocol | undefined,
    stream: Stream.Stream<Uint8Array, unknown>,
  ) => Effect.Effect<Stream.Stream<Uint8Array>>;
}

export class SensitiveMasking extends Context.Service<SensitiveMasking, SensitiveMaskingShape>()(
  "t3/privacy/SensitiveValueMasking/SensitiveMasking",
) {}

type MaskCategory = "IP_LAN" | "IP_PUBLIC" | "HOST" | "MAC" | "EMAIL" | "SECRET" | "VALUE";

const IPV4_PATTERN = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const MAC_PATTERN = /\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g;
const HOST_PATTERN =
  /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:local|lan|home|internal|home\.arpa|ts\.net)\b/gi;
const SECRET_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b|(?<=Bearer\s+)[A-Za-z0-9._~+/-]{16,}/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

const privateIpv4 = (address: string): boolean => {
  const [a, b] = address.split(".").map(Number) as [number, number];
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
};

const classifyValue = (value: string): MaskCategory => {
  if (/^(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(value)) return "MAC";
  if (
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) &&
    value.split(".").every((part) => Number(part) <= 255)
  ) {
    return privateIpv4(value) ? "IP_LAN" : "IP_PUBLIC";
  }
  if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value)) return "EMAIL";
  if (value.includes(".") && HOST_PATTERN.test(value)) {
    HOST_PATTERN.lastIndex = 0;
    return "HOST";
  }
  HOST_PATTERN.lastIndex = 0;
  return "VALUE";
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const threadPrefix = (threadId: ThreadId): string => {
  let hash = 2166136261;
  for (let index = 0; index < threadId.length; index += 1) {
    hash ^= threadId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
};

class ThreadMask {
  private readonly valueToToken = new Map<string, string>();
  private readonly tokenToValue = new Map<string, string>();
  private readonly counters = new Map<MaskCategory, number>();
  private readonly prefix: string;
  private readonly knownValues: Array<string>;

  constructor(threadId: ThreadId, knownValues: ReadonlyArray<string>) {
    this.prefix = `M3M_${threadPrefix(threadId)}_`;
    this.knownValues = knownValues.filter((value) => value.length >= 4);
  }

  addKnownValues(values: ReadonlyArray<string> | undefined): void {
    if (values === undefined) return;
    for (const value of values) {
      if (value.length >= 4 && !this.knownValues.includes(value)) this.knownValues.push(value);
    }
    this.knownValues.sort((left, right) => right.length - left.length);
  }

  private tokenFor(value: string, category?: MaskCategory): string {
    const existing = this.valueToToken.get(value);
    if (existing !== undefined) return existing;
    const resolvedCategory = category ?? classifyValue(value);
    const next = (this.counters.get(resolvedCategory) ?? 0) + 1;
    this.counters.set(resolvedCategory, next);
    const token = `${this.prefix}${resolvedCategory}_${next}`;
    this.valueToToken.set(value, token);
    this.tokenToValue.set(token, value);
    return token;
  }

  maskString(input: string): string {
    let text = input;
    text = text.replace(MAC_PATTERN, (match) => this.tokenFor(match, "MAC"));
    text = text.replace(IPV4_PATTERN, (match) =>
      match === "0.0.0.0" || match.startsWith("127.") ? match : this.tokenFor(match),
    );
    text = text.replace(HOST_PATTERN, (match) => this.tokenFor(match, "HOST"));
    text = text.replace(SECRET_PATTERN, (match) => this.tokenFor(match, "SECRET"));
    text = text.replace(EMAIL_PATTERN, (match) => this.tokenFor(match, "EMAIL"));
    for (const value of this.knownValues.toSorted((left, right) => right.length - left.length)) {
      if (value.includes("M3M_")) continue;
      const pattern = new RegExp(escapeRegExp(value), "gi");
      if (!pattern.test(text)) continue;
      pattern.lastIndex = 0;
      text = text.replace(pattern, (matched) => this.tokenFor(matched));
    }
    return text;
  }

  private tokenToValueLookup(): ReadonlyMap<string, string> {
    return this.tokenToValue;
  }

  private valueForToken(token: string): string | undefined {
    return this.tokenToValue.get(token);
  }

  private knownTokenList(): ReadonlyArray<string> {
    return [...this.tokenToValue.keys()];
  }

  private regexForTokens(): RegExp | undefined {
    if (this.tokenToValue.size === 0) return undefined;
    const alternatives = [...this.tokenToValue.keys()]
      .toSorted((left, right) => right.length - left.length)
      .map(escapeRegExp);
    return new RegExp(alternatives.join("|"), "g");
  }

  restoreText(text: string): string {
    const regex = this.regexForTokens();
    return regex === undefined
      ? text
      : text.replace(regex, (token) => this.valueForToken(token) ?? token);
  }

  restoreWithPending(
    text: string,
    pending: string,
  ): { readonly output: string; readonly pending: string } {
    const regex = this.regexForTokens();
    let combined = pending + text;
    if (regex !== undefined) {
      combined = combined.replace(regex, (token) => this.valueForToken(token) ?? token);
    }
    const tokens = this.knownTokenList();
    let nextPending = "";
    if (tokens.length > 0) {
      const maxLength = tokens.reduce((max, token) => Math.max(max, token.length), 0) - 1;
      for (let length = Math.min(maxLength, combined.length); length > 0; length -= 1) {
        const suffix = combined.slice(-length);
        if (tokens.some((token) => token.startsWith(suffix))) {
          nextPending = suffix;
          break;
        }
      }
    }
    return {
      output: combined.slice(0, combined.length - nextPending.length),
      pending: nextPending,
    };
  }

  maskUnknown(value: unknown): unknown {
    if (typeof value === "string") return this.maskString(value);
    if (Array.isArray(value)) return value.map((item) => this.maskUnknown(item));
    if (typeof value === "object" && value !== null) {
      const output: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        if (entry === undefined) continue;
        output[key] = this.maskUnknown(entry);
      }
      return output;
    }
    return value;
  }

  restoreUnknown(value: unknown): unknown {
    if (typeof value === "string") return this.restoreText(value);
    if (Array.isArray(value)) return value.map((item) => this.restoreUnknown(item));
    if (typeof value === "object" && value !== null) {
      const output: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        if (entry === undefined) continue;
        output[key] = this.restoreUnknown(entry);
      }
      return output;
    }
    return value;
  }

  restoreStreamEvent(
    protocol: "messages" | "responses" | undefined,
    pendingByChannel: Map<string, { readonly pending: string; readonly template: string }>,
    eventText: string,
  ): string {
    const eventLine = /^event:\s*(.+)$/m.exec(eventText)?.[0];
    const dataMatch = /^data:\s*(.+)$/m.exec(eventText);
    if (dataMatch === null) return eventText;
    const data = dataMatch[1]!.trim();
    if (data === "[DONE]") return eventText;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return eventText;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return eventText;
    const record = parsed as Record<string, unknown>;
    const emit = (value: Record<string, unknown>, eventName?: string) =>
      `${eventName === undefined ? "" : `event: ${eventName}\n`}data: ${JSON.stringify(value)}\n\n`;

    const protocolMessages =
      protocol === "messages" ||
      (protocol === undefined && eventLine === "event: content_block_delta");
    if (protocolMessages) {
      const type = record.type;
      if (
        type === "content_block_delta" &&
        typeof record.index === "number" &&
        typeof record.delta === "object" &&
        record.delta !== null
      ) {
        const delta = record.delta as Record<string, unknown>;
        const deltaType = delta.type;
        const field =
          deltaType === "text_delta"
            ? "text"
            : deltaType === "thinking_delta"
              ? "thinking"
              : deltaType === "input_json_delta"
                ? "partial_json"
                : undefined;
        if (field !== undefined && typeof delta[field] === "string") {
          const channel = `${String(deltaType)}:${record.index}`;
          const previous = pendingByChannel.get(channel)?.pending ?? "";
          const restored = this.restoreWithPending(delta[field] as string, previous);
          const template = JSON.stringify({ ...record, delta: { ...delta, [field]: "" } });
          pendingByChannel.set(channel, { pending: restored.pending, template });
          return emit(
            { ...record, delta: { ...delta, [field]: restored.output } },
            "content_block_delta",
          );
        }
      }
      if (type === "content_block_stop" && typeof record.index === "number") {
        const flushes: Array<string> = [];
        for (const [channel, state] of pendingByChannel) {
          if (!channel.endsWith(`:${record.index}`) || state.pending.length === 0) continue;
          const template = JSON.parse(state.template) as Record<string, unknown>;
          const delta = template.delta as Record<string, unknown>;
          const field =
            delta.type === "text_delta"
              ? "text"
              : delta.type === "thinking_delta"
                ? "thinking"
                : "partial_json";
          flushes.push(
            emit(
              { ...template, delta: { ...delta, [field]: state.pending } },
              "content_block_delta",
            ),
          );
          pendingByChannel.delete(channel);
        }
        return `${flushes.join("")}${emit(this.restoreUnknown(record) as Record<string, unknown>, "content_block_stop")}`;
      }
      if (type === "message_stop") {
        const flushes = this.flushAllPending(pendingByChannel, emit);
        return `${flushes}${emit(this.restoreUnknown(record) as Record<string, unknown>, "message_stop")}`;
      }
      return emit(this.restoreUnknown(record) as Record<string, unknown>);
    }

    const eventType = typeof record.type === "string" ? record.type : "";
    if (typeof record.delta === "string" && eventType.endsWith(".delta")) {
      const channel = `${eventType}:${String(record.item_id ?? record.output_index ?? "")}`;
      const previous = pendingByChannel.get(channel)?.pending ?? "";
      const restored = this.restoreWithPending(record.delta, previous);
      const template = JSON.stringify({ ...record, delta: "" });
      pendingByChannel.set(channel, { pending: restored.pending, template });
      return emit({ ...record, delta: restored.output });
    }
    if (eventType.endsWith(".done") || eventType === "response.completed") {
      const channelPrefix = `${eventType.replace(/\.done$/, ".delta")}:`;
      const flushes: Array<string> = [];
      for (const [channel, state] of pendingByChannel) {
        if (!state.pending) continue;
        if (eventType !== "response.completed" && !channel.startsWith(channelPrefix)) continue;
        const template = JSON.parse(state.template) as Record<string, unknown>;
        flushes.push(`data: ${JSON.stringify({ ...template, delta: state.pending })}\n\n`);
        pendingByChannel.delete(channel);
      }
      return `${flushes.join("")}${emit(this.restoreUnknown(record) as Record<string, unknown>)}`;
    }
    return emit(this.restoreUnknown(record) as Record<string, unknown>);
  }

  private flushAllPending(
    pendingByChannel: Map<string, { readonly pending: string; readonly template: string }>,
    emit: (value: Record<string, unknown>, eventName?: string) => string,
  ): string {
    const flushes: Array<string> = [];
    for (const [channel, state] of pendingByChannel) {
      if (!state.pending) continue;
      try {
        const template = JSON.parse(state.template) as Record<string, unknown>;
        if (template.type === "content_block_delta") {
          const delta = template.delta as Record<string, unknown>;
          const field =
            delta.type === "text_delta"
              ? "text"
              : delta.type === "thinking_delta"
                ? "thinking"
                : "partial_json";
          flushes.push(
            emit(
              { ...template, delta: { ...delta, [field]: state.pending } },
              "content_block_delta",
            ),
          );
        } else {
          flushes.push(emit({ ...template, delta: state.pending }));
        }
      } catch {
        // Leave malformed templates out rather than corrupting the stream.
      }
      pendingByChannel.delete(channel);
    }
    return flushes.join("");
  }

  restoreSseChunk(
    protocol: "messages" | "responses" | undefined,
    state: { buffer: string; pending: Map<string, { pending: string; template: string }> },
    incoming: string,
    final: boolean,
  ): string {
    state.buffer += incoming;
    const events: Array<string> = [];
    while (true) {
      const match = /\r?\n\r?\n/.exec(state.buffer);
      if (match === null) break;
      const rawEvent = state.buffer.slice(0, match.index);
      state.buffer = state.buffer.slice(match.index + match[0].length);
      events.push(this.restoreStreamEvent(protocol, state.pending, rawEvent));
    }
    if (final) {
      if (state.buffer.trim().length > 0) {
        events.push(this.restoreStreamEvent(protocol, state.pending, state.buffer));
        state.buffer = "";
      }
      events.push(
        this.flushAllPending(
          state.pending,
          (value, eventName) =>
            `${eventName === undefined ? "" : `event: ${eventName}\n`}data: ${JSON.stringify(value)}\n\n`,
        ),
      );
    }
    return events.join("");
  }
}

interface StoredSession extends MaskingSession {
  readonly mask: ThreadMask;
}

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const masks = new Map<ThreadId, ThreadMask>();
  const sessions = new Map<string, StoredSession>();

  const maskFor = (threadId: ThreadId, knownValues: ReadonlyArray<string> = []): ThreadMask => {
    let mask = masks.get(threadId);
    if (mask === undefined) {
      mask = new ThreadMask(threadId, knownValues);
      masks.set(threadId, mask);
    } else {
      mask.addKnownValues(knownValues);
    }
    return mask;
  };

  const issue: SensitiveMaskingShape["issue"] = Effect.fn("SensitiveMasking.issue")(
    function* (input) {
      const mask = maskFor(input.threadId, input.knownValues);
      const token = yield* random.randomBytes(32).pipe(
        Effect.map((bytes) => Buffer.from(bytes).toString("base64url")),
        Effect.orDie,
      );
      const upstreamOrigin = input.upstreamOrigin.replace(/\/+$/u, "");
      const baseUrl =
        input.provider === "openai"
          ? `${input.origin.replace(/\/+$/u, "")}/inference/mask/${token}/openai/v1`
          : `${input.origin.replace(/\/+$/u, "")}/inference/mask/${token}/anthropic`;
      sessions.set(token, {
        token,
        threadId: input.threadId,
        provider: input.provider,
        upstreamOrigin,
        baseUrl,
        mask,
      });
      return { token, baseUrl };
    },
  );

  const resolve: SensitiveMaskingShape["resolve"] = (token) =>
    Effect.sync(() => sessions.get(token));
  const maskJson: SensitiveMaskingShape["maskJson"] = (session, raw) => {
    const stored = session as StoredSession;
    try {
      const parsed: unknown = JSON.parse(Buffer.from(raw).toString("utf8"));
      return new TextEncoder().encode(JSON.stringify(stored.mask.maskUnknown(parsed)));
    } catch {
      return raw;
    }
  };
  const restoreBody: SensitiveMaskingShape["restoreBody"] = (session, raw) => {
    const stored = session as StoredSession;
    try {
      const parsed: unknown = JSON.parse(Buffer.from(raw).toString("utf8"));
      return new TextEncoder().encode(JSON.stringify(stored.mask.restoreUnknown(parsed)));
    } catch {
      return new TextEncoder().encode(stored.mask.restoreText(Buffer.from(raw).toString("utf8")));
    }
  };
  const restoreStream: SensitiveMaskingShape["restoreStream"] = Effect.fn(
    "SensitiveMasking.restoreStream",
  )(function* (session, protocol, stream) {
    const stored = session as StoredSession;
    const stateRef = yield* Ref.make({
      buffer: "",
      pending: new Map<string, { pending: string; template: string }>(),
    });
    const protocolKind = protocol === "messages" || protocol === "responses" ? protocol : undefined;
    return stream.pipe(
      Stream.decodeText(),
      Stream.concat(Stream.succeed<string | null>(null)),
      Stream.mapEffect((chunk) =>
        Ref.modify(stateRef, (state) => [
          stored.mask.restoreSseChunk(protocolKind, state, chunk ?? "", chunk === null),
          state,
        ]),
      ),
      Stream.filter((text) => text.length > 0),
      Stream.encodeText,
      Stream.orDie,
    );
  });

  return SensitiveMasking.of({ issue, resolve, maskJson, restoreBody, restoreStream });
});

export const layer = Layer.effect(SensitiveMasking, make);
