import type { Env } from "./env";

export type ExtractionKind =
  | "place"
  | "food"
  | "trip"
  | "both"
  | "unclear"
  | "non_food";

export interface PlaceExtraction {
  name?: string;
  area?: string;
  city?: string;
  cuisine?: string;
  price_level?: string;
  notes?: string;
}

export interface FoodExtraction {
  name?: string;
  category?: "Dish to try" | "Recipe";
  cuisine?: string;
  restaurant_name?: string;
  notes?: string;
}

export interface TripExtraction {
  name?: string;
  country?: string;
  region?: string;
  notes?: string;
  lat?: number;
  lng?: number;
}

export interface ExtractionResult {
  kind: ExtractionKind;
  place?: PlaceExtraction;
  food?: FoodExtraction;
  trip?: TripExtraction;
  pipeline_error?: string;
}

const EXTRACTION_PROMPT = `You extract restaurant, food, and travel destination information from Instagram DM / reel captions.
Captions may be Thai, English, Japanese, Korean, or mixed, with emojis and hashtags.
Reply with ONLY valid JSON, no markdown, matching this schema:
{
  "kind": "place" | "food" | "trip" | "both" | "unclear" | "non_food",
  "place": { "name", "area", "city", "cuisine", "price_level", "notes" } or null,
  "food": { "name", "category": "Dish to try" | "Recipe", "cuisine", "restaurant_name", "notes" } or null,
  "trip": { "name", "country", "region", "notes", "lat", "lng" } or null
}
Rules:
- Use a short clean name (first line of the caption, without hashtags/emojis when possible).
- Trip ideas, travel destinations, attractions, scenic spots, cities, islands, itineraries, places to visit → kind "trip" with trip object.
- For trip.region use prefecture, province, state, island, or area labels like Kansai, Hokkaido, Chiang Mai, Swiss Alps.
- Include trip.country when mentioned or strongly implied.
- Include lat/lng only when the caption or location clearly states coordinates; otherwise omit.
- Dish / recipe / cooking / menu / street food / cafe food → kind "food".
- Restaurant / cafe / buffet / named venue → kind "place".
- "both" only when the reel clearly combines a named restaurant venue and a specific dish.
- category must be exactly "Dish to try" or "Recipe".
- Never invent ratings, prices in numbers, or map URLs.
- Leave unknown fields out or use null.
- Do not classify travel-only reels as food or restaurant.
- Only use "non_food" when clearly unrelated to eating, venues, or travel.
- Use "unclear" only when there is truly no food, place, or trip signal.
`;

export function parseExtractionJson(raw: string): ExtractionResult | null {
  const trimmed = raw.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as ExtractionResult;
    if (!parsed.kind) {
      return null;
    }
    normalizeExtraction(parsed);
    return parsed;
  } catch {
    return null;
  }
}

function normalizeExtraction(result: ExtractionResult): void {
  const kinds: ExtractionKind[] = [
    "place",
    "food",
    "trip",
    "both",
    "unclear",
    "non_food",
  ];
  if (!kinds.includes(result.kind)) {
    result.kind = "unclear";
  }
  if (result.place?.name) {
    result.place.name = cleanCandidateName(result.place.name) || result.place.name;
  }
  if (result.food?.name) {
    result.food.name = cleanCandidateName(result.food.name) || result.food.name;
  }
  if (result.trip?.name) {
    result.trip.name = cleanCandidateName(result.trip.name) || result.trip.name;
  }
  if (result.trip) {
    normalizeTripCoords(result.trip);
  }
  if (result.food?.category) {
    const c = String(result.food.category);
    if (c !== "Dish to try" && c !== "Recipe") {
      if (c.toLowerCase().includes("recipe")) {
        result.food.category = "Recipe";
      } else {
        result.food.category = "Dish to try";
      }
    }
  }
}

/** Shorten Instagram captions into a usable place/food name. */
export function cleanCandidateName(raw: string): string | undefined {
  let text = raw.replace(/\r/g, "").trim();
  if (!text) {
    return undefined;
  }
  text = text.split("\n").map((l) => l.trim()).find(Boolean) ?? text;
  text = text
    .replace(/#[^\s#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Drop trailing emoji-heavy flourishes but keep CJK / Thai letters.
  text = text.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]+/gu, " ").replace(/\s+/g, " ").trim();
  if (text.length > 80) {
    text = text.slice(0, 80).trim();
  }
  return text.length > 1 ? text : undefined;
}

const PLACE_HINT_RE =
  /(restaurant|ramen|tonkatsu|cafe|café|porridge|shabu|buffet|@central|dotonbori|cantina|izakaya|bistro|eatery|ร้าน|คาเฟ่|บุฟเฟ่ต์)/i;

const RECIPE_HINT_RE =
  /(recipe|cook at home|5-minute|instant noodle|easy dinner|easy recipe|เมนูง่าย|สูตร|ทำกิน|how to make|cooking)/i;

const FOOD_HINT_RE =
  /(food|dish|menu|noodle|pasta|ramen|sushi|tuna|beef|pork|chicken|dessert|street food|มาม่า|ต้มยำ|อร่อย|เมนู|อาหาร|กิน|ราเมน|ข้าว|หมี่|ก๋วยเตี๋ยว|#food|#recipe|#อร่อย|#เมนู)/i;

const TRIP_HINT_RE =
  /(travel|trip|itinerary|destination|places to visit|must visit|bucket list|sightseeing|attraction|scenic|national park|beach resort|island hop|day trip|city guide|things to do|hidden gem|ทริป|เที่ยว|ที่เที่ยว|แหล่งท่องเที่ยว|ไปเที่ยว|ญี่ปุ่น|เกาหลี|ไต้หวัน|สวิตเซอร์แลนด์|ฮอกไกโด|โอซาก้า|เกาะภูเก็ต|เชียงใหม่|#travel|#trip|#japan|#thailand)/i;

function normalizeTripCoords(trip: TripExtraction): void {
  if (trip.lat != null) {
    const lat = Number(trip.lat);
    trip.lat = Number.isFinite(lat) ? lat : undefined;
  }
  if (trip.lng != null) {
    const lng = Number(trip.lng);
    trip.lng = Number.isFinite(lng) ? lng : undefined;
  }
}

function extractionHasOutcome(result: ExtractionResult): boolean {
  if (result.kind === "place" || result.kind === "both") {
    return Boolean(result.place?.name?.trim());
  }
  if (result.kind === "food") {
    return Boolean(result.food?.name?.trim());
  }
  if (result.kind === "trip") {
    return Boolean(result.trip?.name?.trim());
  }
  return false;
}

export function fallbackExtraction(input: {
  text?: string;
  reelTitles: string[];
  reelUrls: string[];
}): ExtractionResult {
  const blob = [input.text ?? "", ...input.reelTitles, ...input.reelUrls]
    .filter(Boolean)
    .join("\n");
  if (!blob.trim()) {
    return { kind: "unclear" };
  }

  const candidate =
    cleanCandidateName(input.reelTitles[0] ?? "") ||
    cleanCandidateName(input.text ?? "") ||
    cleanCandidateName(blob.split("\n")[0] ?? "");

  const looksLikePrank = /textprank|prank|meme|outfit/i.test(blob);
  const restaurantHints = PLACE_HINT_RE.test(blob);
  const recipeHints = RECIPE_HINT_RE.test(blob);
  const foodHints = FOOD_HINT_RE.test(blob) || recipeHints;
  const tripHints = TRIP_HINT_RE.test(blob);

  if (looksLikePrank && !recipeHints) {
    return { kind: "unclear" };
  }

  if (restaurantHints && !recipeHints && !tripHints && candidate) {
    return {
      kind: "place",
      place: { name: candidate, notes: input.text?.slice(0, 500) },
    };
  }

  if (tripHints && !recipeHints && !restaurantHints && candidate) {
    return {
      kind: "trip",
      trip: {
        name: candidate,
        notes: input.text?.slice(0, 500),
        ...inferTripLocationFromBlob(blob),
      },
    };
  }

  if ((recipeHints || foodHints) && candidate) {
    return {
      kind: "food",
      food: {
        name: candidate,
        category: recipeHints ? "Recipe" : "Dish to try",
        notes: input.text,
      },
    };
  }

  // Nom Nom inbox is food-first: a substantive Instagram reel title
  // (not a short DM like "lol") is worth saving as a dish to try.
  const reelTitleName = cleanCandidateName(input.reelTitles[0] ?? "");
  if (reelTitleName && reelTitleName.length >= 8 && !looksLikePrank) {
    if (tripHints && !foodHints) {
      return {
        kind: "trip",
        trip: {
          name: reelTitleName,
          notes: input.text,
          ...inferTripLocationFromBlob(blob),
        },
      };
    }
    return {
      kind: "food",
      food: {
        name: reelTitleName,
        category: "Dish to try",
        notes: input.text,
      },
    };
  }

  return { kind: "unclear" };
}

const COUNTRY_PATTERNS: { re: RegExp; country: string }[] = [
  { re: /\b(japan|tokyo|osaka|kyoto|hokkaido|kansai|ญี่ปุ่น)\b/i, country: "Japan" },
  { re: /\b(korea|seoul|busan|เกาหลี)\b/i, country: "South Korea" },
  { re: /\b(taiwan|taipei|ไต้หวัน)\b/i, country: "Taiwan" },
  { re: /\b(thailand|bangkok|chiang mai|phuket|เชียงใหม่|ภูเก็ต)\b/i, country: "Thailand" },
  { re: /\b(switzerland|swiss alps|สวิตเซอร์แลนด์)\b/i, country: "Switzerland" },
  { re: /\b(france|paris)\b/i, country: "France" },
  { re: /\b(italy|rome|florence|venice)\b/i, country: "Italy" },
];

const REGION_PATTERNS: { re: RegExp; region: string }[] = [
  { re: /\b(hokkaido|ฮอกไกโด)\b/i, region: "Hokkaido" },
  { re: /\b(kansai)\b/i, region: "Kansai" },
  { re: /\b(osaka|โอซาก้า)\b/i, region: "Osaka" },
  { re: /\b(kyoto)\b/i, region: "Kyoto" },
  { re: /\b(chiang mai|เชียงใหม่)\b/i, region: "Chiang Mai" },
  { re: /\b(swiss alps)\b/i, region: "Swiss Alps" },
  { re: /\b(phuket|ภูเก็ต)\b/i, region: "Phuket" },
];

function inferTripLocationFromBlob(blob: string): Pick<TripExtraction, "country" | "region"> {
  let country: string | undefined;
  let region: string | undefined;
  for (const entry of COUNTRY_PATTERNS) {
    if (entry.re.test(blob)) {
      country = entry.country;
      break;
    }
  }
  for (const entry of REGION_PATTERNS) {
    if (entry.re.test(blob)) {
      region = entry.region;
      break;
    }
  }
  return { country, region };
}

/**
 * Active Workers AI text model for caption extraction.
 * `@cf/meta/llama-3.1-8b-instruct` was deprecated (AiError 5028); this
 * `@cf/meta/llama-3.3-70b-instruct-fp8-fast` variant remains in the catalog
 * and supports the same messages / JSON prompt flow.
 */
export const EXTRACTION_MODEL =
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as const;

/** Normalize Workers AI response shapes into text (or an already-parsed object). */
export function extractAiResponseText(response: unknown): string {
  if (typeof response === "string") {
    return response;
  }
  if (response == null) {
    return "";
  }
  if (typeof response !== "object") {
    return String(response);
  }

  const obj = response as Record<string, unknown>;

  // Already a parsed extraction object.
  if (typeof obj.kind === "string") {
    return JSON.stringify(obj);
  }

  if (typeof obj.response === "string") {
    return obj.response;
  }
  if (obj.response != null && typeof obj.response === "object") {
    return JSON.stringify(obj.response);
  }

  // OpenAI-compatible / choices[] shape.
  const choices = obj.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    if (typeof first?.text === "string") {
      return first.text;
    }
    const message = first?.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string") {
      return message.content;
    }
    if (Array.isArray(message?.content)) {
      return message.content
        .map((part) => {
          if (typeof part === "string") {
            return part;
          }
          if (
            part &&
            typeof part === "object" &&
            typeof (part as { text?: unknown }).text === "string"
          ) {
            return (part as { text: string }).text;
          }
          return "";
        })
        .join("");
    }
  }

  if (typeof obj.result === "string") {
    return obj.result;
  }
  if (obj.result != null && typeof obj.result === "object") {
    return JSON.stringify(obj.result);
  }

  return JSON.stringify(response);
}

export async function runExtraction(
  env: Env,
  input: {
    text?: string;
    reelTitles: string[];
    reelUrls: string[];
  },
): Promise<ExtractionResult> {
  const userContent = [
    "Message text:",
    input.text ?? "(none)",
    "Reel titles:",
    input.reelTitles.length ? input.reelTitles.join("\n") : "(none)",
    "Reel URLs:",
    input.reelUrls.length ? input.reelUrls.join("\n") : "(none)",
  ].join("\n");

  let aiResult: ExtractionResult | null = null;

  try {
    const response = await env.AI.run(EXTRACTION_MODEL, {
      messages: [
        { role: "system", content: EXTRACTION_PROMPT },
        { role: "user", content: userContent },
      ],
      max_tokens: 512,
      temperature: 0.1,
    });

    const text = extractAiResponseText(response);
    aiResult = parseExtractionJson(text);
    if (aiResult && extractionHasOutcome(aiResult)) {
      return aiResult;
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "ai_extraction_failed",
        model: EXTRACTION_MODEL,
        err: String(err),
      }),
    );
  }

  const fallback = fallbackExtraction(input);
  if (extractionHasOutcome(fallback)) {
    return fallback;
  }

  return aiResult ?? fallback;
}
