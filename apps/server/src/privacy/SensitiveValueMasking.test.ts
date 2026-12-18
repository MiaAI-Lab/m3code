import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as SensitiveMasking from "./SensitiveValueMasking.ts";

const thread = ThreadId.make("thread-mask-1");
const testMaskingLayer = SensitiveMasking.layer.pipe(
  Layer.provide(
    Layer.succeed(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => new Uint8Array(size).fill(7)),
    ),
  ),
);

const mask = (request: Record<string, unknown>, knownValues: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const service = yield* SensitiveMasking.SensitiveMasking;
    const issued = yield* service.issue({
      threadId: thread,
      provider: "anthropic",
      upstreamOrigin: "https://api.anthropic.com",
      origin: "http://127.0.0.1:3773",
      knownValues,
    });
    const session = yield* service.resolve(issued.token);
    if (session === undefined) throw new Error("session missing");
    const masked = service.maskJson(session, new TextEncoder().encode(JSON.stringify(request)));
    return {
      service,
      session,
      masked: JSON.parse(Buffer.from(masked).toString("utf8")) as Record<string, unknown>,
    };
  });

it.effect("masks known values and common secret patterns, then restores the body", () =>
  Effect.gen(function* () {
    const original = {
      model: "claude-sonnet",
      system:
        "Alice's homelab at 192.168.1.20 and 10.2.3.4, NAS nas.home.lan, MAC aa:bb:cc:dd:ee:ff",
      messages: [
        {
          role: "user",
          content:
            "key sk-abcdefghijklmnopqrstuvwxyz012345 token ghp_abcdefghijklmnopqrstuvwxyz0123456789 email alice@example.com token 203.0.113.5",
        },
      ],
    };
    const { service, session, masked } = yield* mask(original, ["alice"]);
    const system = masked.system as string;
    expect(system).not.toContain("192.168.1.20");
    expect(system).not.toContain("10.2.3.4");
    expect(system).not.toContain("nas.home.lan");
    expect(system).not.toContain("aa:bb:cc:dd:ee:ff");
    expect(system).not.toContain("Alice");
    expect(system).toMatch(/M3M_[0-9A-F]{8}_IP_LAN_\d+/);
    expect(system).toMatch(/M3M_[0-9A-F]{8}_HOST_\d+/);
    expect(system).toMatch(/M3M_[0-9A-F]{8}_MAC_\d+/);
    expect(masked.model).toBe("claude-sonnet");
    const contents = JSON.stringify(masked.messages);
    expect(contents).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
    expect(contents).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(contents).not.toContain("alice@example.com");
    expect(contents).not.toContain("203.0.113.5");
    expect(contents).toMatch(/M3M_[0-9A-F]{8}_SECRET_\d+/);
    expect(contents).toMatch(/M3M_[0-9A-F]{8}_EMAIL_\d+/);

    const restored = service.restoreBody(session, new TextEncoder().encode(JSON.stringify(masked)));
    expect(JSON.parse(Buffer.from(restored).toString("utf8"))).toEqual(original);
  }).pipe(Effect.provide(testMaskingLayer)),
);

it.effect("keeps placeholders deterministic per thread across requests", () =>
  Effect.gen(function* () {
    const first = yield* mask({ system: "host 192.168.1.20" });
    const second = yield* mask({ system: "again 192.168.1.20" });
    expect(String(first.masked.system).replace("host", "again")).toBe(String(second.masked.system));
    expect(String(first.masked.system).match(/M3M_[0-9A-F]{8}_IP_LAN_\d+/)![0]).toBe(
      String(second.masked.system).match(/M3M_[0-9A-F]{8}_IP_LAN_\d+/)![0],
    );
  }).pipe(Effect.provide(testMaskingLayer)),
);

it.effect("restores placeholders split across Anthropic SSE chunks", () =>
  Effect.gen(function* () {
    const { service, session, masked } = yield* mask({ system: "host 192.168.1.20" });
    const token = String(masked.system).match(/M3M_[0-9A-F]{8}_IP_LAN_\d+/)![0];
    const cut = Math.min(8, token.length - 1);
    const events = [
      `event: content_block_delta\ndata: ${JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: `address ${token.slice(0, cut)}` },
      })}\n\n`,
      `event: content_block_delta\ndata: ${JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: `${token.slice(cut)}.` },
      })}\n\n`,
      `event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
    ];
    const upstream = Stream.make(...events.map((event) => new TextEncoder().encode(event)));
    const restored = yield* service.restoreStream(session, "messages", upstream);
    const chunks = yield* Stream.runCollect(restored);
    const text = Buffer.concat(Array.from(chunks, (chunk) => Buffer.from(chunk))).toString("utf8");
    expect(text).toContain('"text":"address "');
    expect(text).toContain('"192.168.1.20."');
    expect(text).not.toContain(token);
  }).pipe(Effect.provide(testMaskingLayer)),
);

it.effect("restores placeholders split across Responses SSE chunks", () =>
  Effect.gen(function* () {
    const { service, session, masked } = yield* mask({ system: "nas.home.lan" });
    const token = String(masked.system).match(/M3M_[0-9A-F]{8}_HOST_\d+/)![0];
    const first = token.slice(0, 10);
    const second = token.slice(10);
    const events = [
      `data: ${JSON.stringify({
        type: "response.output_text.delta",
        item_id: "item_1",
        output_index: 0,
        delta: `host ${first}`,
      })}\n\n`,
      `data: ${JSON.stringify({
        type: "response.output_text.delta",
        item_id: "item_1",
        output_index: 0,
        delta: `${second} online`,
      })}\n\n`,
      `data: ${JSON.stringify({
        type: "response.output_text.done",
        item_id: "item_1",
        output_index: 0,
        text: `host ${token} online`,
      })}\n\n`,
    ];
    const upstream = Stream.make(...events.map((event) => new TextEncoder().encode(event)));
    const restored = yield* service.restoreStream(session, "responses", upstream);
    const chunks = yield* Stream.runCollect(restored);
    const text = Buffer.concat(Array.from(chunks, (chunk) => Buffer.from(chunk))).toString("utf8");
    expect(text).toContain("nas.home.lan online");
    expect(text).not.toContain(token);
  }).pipe(Effect.provide(testMaskingLayer)),
);
