import { describe, expect, it } from "vitest";
import type { TripRow } from "../src/db";
import {
  UNKNOWN_COUNTRY_LABEL,
  UNKNOWN_REGION_LABEL,
  groupTripsByCountryRegion,
} from "../src/trips";

function trip(partial: Partial<TripRow> & Pick<TripRow, "id" | "name">): TripRow {
  return {
    country: null,
    region: null,
    notes: null,
    source_url: null,
    image_url: null,
    lat: null,
    lng: null,
    status: "want_to_go",
    added_by: "Pat",
    added_date: "2026-12-03",
    visit_date: null,
    visit_notes: null,
    created_at: "2026-12-03",
    updated_at: "2026-12-03",
    ...partial,
  };
}

describe("groupTripsByCountryRegion", () => {
  it("groups by country and region with unknown buckets", () => {
    const rows = [
      trip({ id: 1, name: "Fushimi Inari", country: "Japan", region: "Kansai" }),
      trip({ id: 2, name: "Otaru Canal", country: "Japan", region: "Hokkaido" }),
      trip({ id: 3, name: "Mystery lake", country: null, region: null }),
      trip({ id: 4, name: "Old town", country: "Thailand", region: null }),
    ];
    const grouped = groupTripsByCountryRegion(rows);
    expect(grouped.map((g) => g.name)).toEqual(["Japan", "Thailand", UNKNOWN_COUNTRY_LABEL]);
    const japan = grouped.find((g) => g.name === "Japan");
    expect(japan?.regions.map((r) => r.name).sort()).toEqual(["Hokkaido", "Kansai"]);
    const unknownCountry = grouped.find((g) => g.name === UNKNOWN_COUNTRY_LABEL);
    expect(unknownCountry?.regions[0].name).toBe(UNKNOWN_REGION_LABEL);
    const thailand = grouped.find((g) => g.name === "Thailand");
    expect(thailand?.regions[0].name).toBe(UNKNOWN_REGION_LABEL);
  });
});