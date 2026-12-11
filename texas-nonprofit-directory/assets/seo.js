// URL and naming helpers shared by the browser, the data build and the SEO Worker.
// Keep this file free of browser-only APIs: worker/index.js and scripts/build-data.mjs import it.

import { NTEE_MAJOR } from "./codes.js";

export const SITE_ORIGIN = "https://txnonprofit.com";

// "Habitat for Humanity of Austin, Inc." -> "habitat-for-humanity-of-austin-inc"
export function slugify(text, max = 80) {
  return String(text ?? "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, max)
    .replace(/-+$/, "");
}

export const orgPath = (ein, name) => {
  const slug = slugify(name);
  return `/nonprofit/${ein}${slug ? `-${slug}` : ""}`;
};
export const cityPath = (city) => `/texas/${slugify(city)}`;

// Cause hubs use the NTEE major group (first letter of the NTEE code). "Unknown" (Z) gets no hub.
export const CAUSE_SLUGS = Object.fromEntries(
  Object.entries(NTEE_MAJOR).filter(([k]) => k !== "Z").map(([k, label]) => [k, slugify(label)]),
);
export const CAUSE_BY_SLUG = Object.fromEntries(Object.entries(CAUSE_SLUGS).map(([k, s]) => [s, k]));
export const causeLetter = (ntee) => (ntee && NTEE_MAJOR[ntee[0]] && ntee[0] !== "Z" ? ntee[0] : "");
export const causePath = (letter) => `/cause/${CAUSE_SLUGS[letter]}`;
export const cityCausePath = (city, letter) => `${cityPath(city)}/${CAUSE_SLUGS[letter]}`;

// Compact rows in data/places and data/causes files: [ein, name, city, ntee, revenue]
export const R = { EIN: 0, NAME: 1, CITY: 2, NTEE: 3, REV: 4 };

// Cities need at least this many organizations to get city x cause pages,
// and a cause needs this many organizations in that city.
export const CITY_CAUSE_MIN_CITY = 150;
export const CITY_CAUSE_MIN_ORGS = 3;
export const CITY_PAGE_SIZE = 200;
