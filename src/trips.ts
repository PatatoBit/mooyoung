import type { TripRow } from "./db";

export const UNKNOWN_COUNTRY_LABEL = "Unknown country";
export const UNKNOWN_REGION_LABEL = "Other / unknown region";

export interface TripRegionGroup {
  name: string;
  items: TripRow[];
}

export interface TripCountryGroup {
  name: string;
  regions: TripRegionGroup[];
  total: number;
}

export function normalizeTripRegion(region: string | null | undefined): string {
  const trimmed = region?.trim();
  if (trimmed) {
    return trimmed;
  }
  return UNKNOWN_REGION_LABEL;
}

export function normalizeTripCountry(country: string | null | undefined): string {
  const trimmed = country?.trim();
  if (trimmed) {
    return trimmed;
  }
  return UNKNOWN_COUNTRY_LABEL;
}

/** Group saved trips by country, then region, for the Trips tab list. */
export function groupTripsByCountryRegion(trips: TripRow[]): TripCountryGroup[] {
  const byCountry = new Map<string, Map<string, TripRow[]>>();

  for (const trip of trips) {
    const country = normalizeTripCountry(trip.country);
    const region = normalizeTripRegion(trip.region);
    if (!byCountry.has(country)) {
      byCountry.set(country, new Map());
    }
    const regionMap = byCountry.get(country)!;
    if (!regionMap.has(region)) {
      regionMap.set(region, []);
    }
    regionMap.get(region)!.push(trip);
  }

  const countries = [...byCountry.keys()].sort((a, b) => {
    if (a === UNKNOWN_COUNTRY_LABEL) {
      return 1;
    }
    if (b === UNKNOWN_COUNTRY_LABEL) {
      return -1;
    }
    return a.localeCompare(b);
  });

  return countries.map((country) => {
    const regionMap = byCountry.get(country)!;
    const regions = [...regionMap.keys()].sort((a, b) => {
      if (a === UNKNOWN_REGION_LABEL) {
        return 1;
      }
      if (b === UNKNOWN_REGION_LABEL) {
        return -1;
      }
      return a.localeCompare(b);
    });

    const regionGroups: TripRegionGroup[] = regions.map((name) => ({
      name,
      items: regionMap.get(name)!.sort((x, y) => x.name.localeCompare(y.name)),
    }));

    const total = regionGroups.reduce((sum, r) => sum + r.items.length, 0);
    return { name: country, regions: regionGroups, total };
  });
}