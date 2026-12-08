import { describe, expect, it, vi } from "vitest";
import {
  EXTRACTION_MODEL,
  cleanCandidateName,
  extractAiResponseText,
  fallbackExtraction,
  parseExtractionJson,
  runExtraction,
} from "../src/ai";
import type { Env } from "../src/env";

describe("parseExtractionJson", () => {
  it("parses JSON embedded in text", () => {
    const raw = 'Here you go: {"kind":"place","place":{"name":"Tora Ramen"}}';
    const result = parseExtractionJson(raw);
    expect(result?.kind).toBe("place");
    expect(result?.place?.name).toBe("Tora Ramen");
  });

  it("returns null for invalid JSON", () => {
    expect(parseExtractionJson("not json")).toBeNull();
  });

  it("cleans long caption names", () => {
    const raw = JSON.stringify({
      kind: "food",
      food: {
        name: "12 easy dinner ideas 💡\n#food #dinnerideas",
        category: "Recipe",
      },
    });
    const result = parseExtractionJson(raw);
    expect(result?.food?.name).toBe("12 easy dinner ideas");
  });
});

describe("cleanCandidateName", () => {
  it("keeps the first line and strips hashtags", () => {
    expect(
      cleanCandidateName(
        "มาม่าต้มยำหมูสับน้ำข้น แซ่บบบ🔥✨\n#อร่อย #เมนูง่ายๆ #มาม่าต้มยำหมูสับ",
      ),
    ).toBe("มาม่าต้มยำหมูสับน้ำข้น แซ่บบบ");
  });
});

describe("fallbackExtraction", () => {
  it("detects place from ramen hint", () => {
    const result = fallbackExtraction({
      text: "Check this ramen spot",
      reelTitles: ["Tora Ramen Bangkok"],
      reelUrls: [],
    });
    expect(result.kind).toBe("place");
    expect(result.place?.name).toContain("Tora");
  });

  it("detects Thai recipe/food captions", () => {
    const result = fallbackExtraction({
      reelTitles: [
        "มาม่าต้มยำหมูสับน้ำข้น แซ่บบบ🔥✨\n#อร่อย #เมนูง่ายๆ #มาม่าต้มยำหมูสับ\n#aonzfooddiary",
      ],
      reelUrls: ["https://www.instagram.com/reel/DdOOCX5glrJ/"],
    });
    expect(result.kind).toBe("food");
    expect(result.food?.name).toContain("มาม่าต้มยำ");
    expect(result.food?.category).toBe("Recipe");
  });

  it("returns unclear for empty input", () => {
    expect(fallbackExtraction({ reelTitles: [], reelUrls: [] }).kind).toBe(
      "unclear",
    );
  });

  it("detects trip destinations from travel hints", () => {
    const result = fallbackExtraction({
      reelTitles: ["5 days in Hokkaido travel guide"],
      reelUrls: ["https://www.instagram.com/reel/TRIP123/"],
    });
    expect(result.kind).toBe("trip");
    expect(result.trip?.name).toContain("Hokkaido");
    expect(result.trip?.country).toBe("Japan");
    expect(result.trip?.region).toBe("Hokkaido");
  });

  it("prefers trip over food when travel hints dominate", () => {
    const result = fallbackExtraction({
      reelTitles: ["Hidden gems in Chiang Mai | Thailand travel"],
      reelUrls: [],
    });
    expect(result.kind).toBe("trip");
    expect(result.trip?.country).toBe("Thailand");
    expect(result.trip?.region).toBe("Chiang Mai");
  });
});

describe("extractAiResponseText", () => {
  it("reads response string field", () => {
    expect(extractAiResponseText({ response: '{"kind":"food"}' })).toBe(
      '{"kind":"food"}',
    );
  });

  it("stringifies already-parsed extraction objects", () => {
    const parsed = extractAiResponseText({
      kind: "place",
      place: { name: "Tora" },
    });
    expect(JSON.parse(parsed).kind).toBe("place");
  });

  it("reads OpenAI-style choices[].message.content", () => {
    expect(
      extractAiResponseText({
        choices: [{ message: { content: '{"kind":"trip"}' } }],
      }),
    ).toBe('{"kind":"trip"}');
  });
});

describe("runExtraction", () => {
  it("uses the configured non-deprecated model id", async () => {
    const run = vi.fn().mockResolvedValue({
      response: JSON.stringify({
        kind: "food",
        food: { name: "Buldak wrap", category: "Dish to try" },
      }),
    });
    const env = { AI: { run } } as unknown as Env;
    await runExtraction(env, {
      text: "yum",
      reelTitles: ["Buldak"],
      reelUrls: [],
    });
    expect(EXTRACTION_MODEL).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    expect(run.mock.calls[0][0]).toBe(EXTRACTION_MODEL);
  });

  it("uses AI output when valid", async () => {
    const run = vi.fn().mockResolvedValue({
      response: JSON.stringify({
        kind: "food",
        food: {
          name: "Buldak wrap",
          category: "Dish to try",
        },
      }),
    });
    const env = { AI: { run } } as unknown as Env;
    const result = await runExtraction(env, {
      text: "yum",
      reelTitles: ["Buldak"],
      reelUrls: [],
    });
    expect(result.kind).toBe("food");
    expect(result.food?.name).toBe("Buldak wrap");
  });

  it("parses already-object AI responses", async () => {
    const run = vi.fn().mockResolvedValue({
      kind: "food",
      food: { name: "Pad Thai", category: "Dish to try" },
    });
    const env = { AI: { run } } as unknown as Env;
    const result = await runExtraction(env, {
      text: "yum",
      reelTitles: ["Pad Thai"],
      reelUrls: [],
    });
    expect(result.kind).toBe("food");
    expect(result.food?.name).toBe("Pad Thai");
  });

  it("falls back when AI fails and logs the model once", async () => {
    const run = vi.fn().mockRejectedValue(new Error("ai down"));
    const env = { AI: { run } } as unknown as Env;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runExtraction(env, {
      text: "recipe for ramen at home",
      reelTitles: [],
      reelUrls: [],
    });
    expect(result.kind).toBe("food");
    const failLogs = errSpy.mock.calls.filter(
      (c) =>
        typeof c[0] === "string" &&
        c[0].includes('"msg":"ai_extraction_failed"'),
    );
    expect(failLogs).toHaveLength(1);
    expect(failLogs[0][0]).toContain(`"model":"${EXTRACTION_MODEL}"`);
    errSpy.mockRestore();
  });

  it("falls back when AI returns unclear for a food reel", async () => {
    const run = vi.fn().mockResolvedValue({
      response: JSON.stringify({ kind: "unclear" }),
    });
    const env = { AI: { run } } as unknown as Env;
    const result = await runExtraction(env, {
      text: undefined,
      reelTitles: [
        "มาม่าต้มยำหมูสับน้ำข้น แซ่บบบ🔥✨\n#อร่อย #เมนูง่ายๆ #มาม่าต้มยำหมูสับ",
      ],
      reelUrls: ["https://www.instagram.com/reel/DdOOCX5glrJ/"],
    });
    expect(result.kind).toBe("food");
    expect(result.food?.name).toContain("มาม่าต้มยำ");
  });
});
