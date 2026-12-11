// Loading helpers for the generated data files (see scripts/build-data.mjs).
// Paths are absolute so they work from nested URLs such as /nonprofit/… and /texas/….
import { slugify, causeLetter } from "./seo.js";

// Index row layout — keep in sync with build-data.mjs.
export const F = { EIN: 0, NAME: 1, CITY: 2, ZIP: 3, NTEE: 4, SUB: 5, REV: 6, YEAR: 7, DED: 8, SORT: 9, ASSETS: 10 };

let indexPromise;
export function loadIndex() {
  indexPromise ??= fetch("/data/index.json").then((r) => {
    if (!r.ok) throw new Error(`Could not load directory index (HTTP ${r.status})`);
    return r.json();
  });
  return indexPromise;
}

export async function loadMeta() {
  try {
    const r = await fetch("/data/meta.json");
    return r.ok ? r.json() : null;
  } catch {
    return null;
  }
}

export async function loadOrg(ein) {
  const r = await fetch(`/data/orgs/${ein.slice(0, 3)}.json`);
  if (!r.ok) return null;
  const shard = await r.json();
  return shard[ein] ?? null;
}

const getJSON = (path) => fetch(path).then((r) => (r.ok ? r.json() : null)).catch(() => null);

// Totals, cause and city counts and the largest organizations; much smaller than index.json.
let hubsPromise;
export const loadHubs = () => (hubsPromise ??= getJSON("/data/hubs.json"));

// Organizations near `o` for "More nonprofits in {city}": same cause first, else the largest in the city.
export async function loadSimilar(o) {
  const city = slugify(o.city);
  const letter = causeLetter(o.ntee);
  const place = await getJSON(`/data/places/${city}.json`);
  if (!place) return [];
  const sameCause = letter && place.cityCauses?.includes(letter) ? await getJSON(`/data/places/${city}/c-${letter}.json`) : null;
  return sameCause?.length > 1 ? sameCause : place.top;
}

export async function showSampleNotice() {
  const meta = await loadMeta();
  const el = document.getElementById("notice");
  if (!el || !meta) return meta;
  if (meta.sample) {
    el.hidden = false;
    el.querySelector(".wrap").innerHTML =
      "<strong>Demo data.</strong> These are fictional sample records. Run <code>node scripts/build-data.mjs</code> " +
      "(or deploy with the included GitHub Action) to load every Texas organization from the IRS.";
  }
  return meta;
}
