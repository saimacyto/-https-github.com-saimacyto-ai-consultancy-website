#!/usr/bin/env node
// Builds the directory's data files from the IRS Exempt Organizations
// Business Master File (EO BMF) extract for Texas.
//
//   node scripts/build-data.mjs                     # download eo_tx.csv from irs.gov
//   node scripts/build-data.mjs --input file.csv    # use a local copy
//   node scripts/build-data.mjs --input sample/eo_tx_sample.csv --sample
//
// Output (written to ./data):
//   index.json        compact search index, one row per organization
//   orgs/NNN.json     full records, sharded by the first three digits of the EIN
//   meta.json         build date, source, record count
//   hubs.json         totals, causes, cities and the largest organizations (home page, guides)
//   places/…, causes/…  city and cause hub data for the SEO Worker (worker/index.js)
//   ../sitemap.xml, ../sitemaps/*.xml  sitemaps for search engines
//   badges/<EIN>.svg  embeddable Star badges for approved profiles (see build-badges.mjs)

import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBadges } from "./build-badges.mjs";
import {
  SITE_ORIGIN, slugify, orgPath, cityPath, causeLetter, causePath, cityCausePath,
  CITY_CAUSE_MIN_CITY, CITY_CAUSE_MIN_ORGS, CITY_PAGE_SIZE,
} from "../assets/seo.js";

const IRS_URL = "https://www.irs.gov/pub/irs-soi/eo_tx.csv";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data");

const args = process.argv.slice(2);
const inputIdx = args.indexOf("--input");
const inputPath = inputIdx >= 0 ? args[inputIdx + 1] : null;
const isSample = args.includes("--sample");

// RFC 4180 CSV parser (handles quoted fields, embedded commas and quotes).
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const titleCase = (s) =>
  s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|And|The|For|In|On|At|To|A|An)\b/g, (m, w, off) => (off === 0 ? m : m.toLowerCase()))
    .replace(/\b(Inc|Llc|Usa|Ymca|Ywca|Pta|Ptsa|Pto|Vfw|Ii|Iii|Iv)\b/gi, (m) =>
      ({ inc: "Inc", llc: "LLC" })[m.toLowerCase()] ?? m.toUpperCase());

// IRS city names are abbreviated and sometimes misspelled ("CORP CHRISTI", "FT WORTH", "MC KINNEY"),
// which would split one city across several hub pages. Normalize them to the real place name.
const CITY_FIX = {
  "corp christi": "Corpus Christi", "corpus christ": "Corpus Christi", "corpus cristi": "Corpus Christi",
  "corpus chrsti": "Corpus Christi", "ft forth": "Fort Worth", "ft sm houston": "Fort Sam Houston",
  "mt belvieu": "Mont Belvieu", "mont belvue": "Mont Belvieu", "providnce vlg": "Providence Village",
};
const cityAliases = {}; // old hub slug -> normalized hub slug, so old URLs can redirect
const cityName = (raw) => {
  const plain = titleCase(raw.trim().replace(/\s+/g, " "));
  const s = CITY_FIX[plain.toLowerCase()] ?? plain
    .replace(/^Ft\.? /, "Fort ").replace(/^Mt\.? /, "Mount ")
    .replace(/\bSpgs\b/g, "Springs").replace(/\bHts\b/g, "Heights").replace(/\bVlg\b/g, "Village").replace(/\bVly\b/g, "Valley").replace(/\bLk\b/g, "Lake")
    .replace(/\bMc ?([a-z])/gi, (m, c) => `Mc${c.toUpperCase()}`);
  const from = slugify(plain), to = slugify(s);
  if (from && to && from !== to) cityAliases[from] = to;
  return s;
};

const num = (v) => {
  const n = Number(String(v ?? "").trim());
  return Number.isFinite(n) ? n : 0;
};

async function loadCSV() {
  if (inputPath) return readFile(inputPath, "utf8");
  console.log(`Downloading ${IRS_URL} ...`);
  // irs.gov sometimes rejects requests without a browser-like User-Agent; retry transient failures.
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(IRS_URL, { headers: { "User-Agent": "Mozilla/5.0 (texas-nonprofit-directory data build)" } });
    if (res.ok) return res.text();
    if (attempt === 4) throw new Error(`IRS download failed: HTTP ${res.status}`);
    console.log(`HTTP ${res.status}, retrying in ${2 ** attempt}s ...`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** (attempt - 1)));
  }
}

const text = await loadCSV();
const [header, ...records] = parseCSV(text);
const col = Object.fromEntries(header.map((h, i) => [h.trim().toUpperCase(), i]));
for (const required of ["EIN", "NAME", "CITY", "STATE", "ZIP", "SUBSECTION"]) {
  if (!(required in col)) throw new Error(`Missing column ${required} in input`);
}
const get = (r, k) => (k in col ? (r[col[k]] ?? "").trim() : "");

const index = [];
const shards = {};
for (const r of records) {
  if (get(r, "STATE") !== "TX") continue;
  const ein = get(r, "EIN").padStart(9, "0");
  const ruling = get(r, "RULING");
  const org = {
    ein,
    name: titleCase(get(r, "NAME")),
    careOf: get(r, "ICO") ? titleCase(get(r, "ICO").replace(/^%\s*/, "")) : "",
    street: titleCase(get(r, "STREET")),
    city: cityName(get(r, "CITY")),
    state: "TX",
    zip: get(r, "ZIP"),
    group: get(r, "GROUP"),
    subsection: get(r, "SUBSECTION").padStart(2, "0"),
    affiliation: get(r, "AFFILIATION"),
    classification: get(r, "CLASSIFICATION"),
    ruling,
    deductibility: get(r, "DEDUCTIBILITY"),
    foundation: get(r, "FOUNDATION").padStart(2, "0"),
    organization: get(r, "ORGANIZATION"),
    status: get(r, "STATUS"),
    taxPeriod: get(r, "TAX_PERIOD"),
    assetCode: get(r, "ASSET_CD"),
    incomeCode: get(r, "INCOME_CD"),
    filingReq: get(r, "FILING_REQ_CD"),
    pfFilingReq: get(r, "PF_FILING_REQ_CD"),
    assets: num(get(r, "ASSET_AMT")),
    income: num(get(r, "INCOME_AMT")),
    revenue: num(get(r, "REVENUE_AMT")),
    ntee: get(r, "NTEE_CD"),
    sortName: titleCase(get(r, "SORT_NAME")),
  };
  // Compact index row: [ein, name, city, zip5, ntee, subsection, revenue, rulingYear, deductibility, sortName, assets]
  index.push([
    org.ein, org.name, org.city, org.zip.slice(0, 5), org.ntee, org.subsection,
    org.revenue, ruling ? Number(ruling.slice(0, 4)) || 0 : 0, org.deductibility, org.sortName, org.assets,
  ]);
  (shards[ein.slice(0, 3)] ??= {})[ein] = org;
}

// Organizations the IRS has approved but not yet added to the EO BMF, listed from their
// determination letters (data/manual-orgs.json). The IRS record replaces one once it appears.
const manual = JSON.parse(await readFile(join(OUT, "manual-orgs.json"), "utf8").catch(() => "{}"));
for (const org of Object.values(manual)) {
  const ein = org.ein.padStart(9, "0");
  if (shards[ein.slice(0, 3)]?.[ein]) continue;
  index.push([
    ein, org.name, org.city, org.zip.slice(0, 5), org.ntee, org.subsection,
    org.revenue, Number(org.ruling.slice(0, 4)) || 0, org.deductibility, org.sortName, org.assets,
  ]);
  (shards[ein.slice(0, 3)] ??= {})[ein] = { ...org, ein };
}

index.sort((a, b) => a[1].localeCompare(b[1]));

await rm(join(OUT, "orgs"), { recursive: true, force: true });
await mkdir(join(OUT, "orgs"), { recursive: true });
await writeFile(join(OUT, "index.json"), JSON.stringify(index));
for (const [prefix, orgs] of Object.entries(shards)) {
  await writeFile(join(OUT, "orgs", `${prefix}.json`), JSON.stringify(orgs));
}
const meta = {
  generated: new Date().toISOString(),
  source: inputPath && !isSample ? `local file ${inputPath}` : isSample ? "sample" : IRS_URL,
  sample: isSample,
  count: index.length,
};
await writeFile(join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
console.log(`Wrote ${index.length} Texas organizations across ${Object.keys(shards).length} shards.`);

// ---- Hub data for the SEO Worker, the home page and the guides ----------------------------
const row = (r) => [r[0], r[1], r[2], r[4], r[6]]; // [ein, name, city, ntee, revenue]
const byRevenue = (a, b) => b[4] - a[4] || a[1].localeCompare(b[1]);
let files = Object.keys(shards).length + 3;

const cities = new Map(); // slug -> { names: Map(spelling -> n), rows: [] }
const causeRows = {};
for (const r of index) {
  const slug = slugify(r[2]);
  if (slug) {
    const c = cities.get(slug) ?? { names: new Map(), rows: [] };
    c.names.set(r[2], (c.names.get(r[2]) ?? 0) + 1);
    c.rows.push(row(r));
    cities.set(slug, c);
  }
  const letter = causeLetter(r[4]);
  if (letter) (causeRows[letter] ??= []).push(row(r));
}

await rm(join(OUT, "places"), { recursive: true, force: true });
await rm(join(OUT, "causes"), { recursive: true, force: true });
await mkdir(join(OUT, "places"), { recursive: true });
await mkdir(join(OUT, "causes"), { recursive: true });

const placeList = [];
const hubURLs = [];
for (const [slug, c] of cities) {
  const name = [...c.names].sort((a, b) => b[1] - a[1])[0][0];
  const rows = c.rows.sort((a, b) => a[1].localeCompare(b[1]));
  const causes = {};
  for (const r of rows) { const l = causeLetter(r[3]); if (l) causes[l] = (causes[l] ?? 0) + 1; }
  const pages = Math.ceil(rows.length / CITY_PAGE_SIZE);
  const cityCauses = rows.length >= CITY_CAUSE_MIN_CITY
    ? Object.keys(causes).filter((l) => causes[l] >= CITY_CAUSE_MIN_ORGS).sort() : [];
  await mkdir(join(OUT, "places", slug), { recursive: true });
  await writeFile(join(OUT, "places", `${slug}.json`), JSON.stringify({
    name, slug, count: rows.length, pages, causes, cityCauses, top: [...rows].sort(byRevenue).slice(0, 12),
  }));
  for (let p = 0; p < pages; p++) {
    await writeFile(join(OUT, "places", slug, `p${p + 1}.json`), JSON.stringify(rows.slice(p * CITY_PAGE_SIZE, (p + 1) * CITY_PAGE_SIZE)));
  }
  for (const l of cityCauses) {
    await writeFile(join(OUT, "places", slug, `c-${l}.json`), JSON.stringify(rows.filter((r) => causeLetter(r[3]) === l).sort(byRevenue).slice(0, 300)));
    hubURLs.push(cityCausePath(name, l));
  }
  files += 1 + pages + cityCauses.length;
  placeList.push([name, slug, rows.length]);
  hubURLs.push(cityPath(name));
}
placeList.sort((a, b) => a[0].localeCompare(b[0]));
await writeFile(join(OUT, "places", "_all.json"), JSON.stringify(placeList));
// Old city URLs redirect when IRS spellings are normalized; keep only aliases that point at a real hub.
await writeFile(join(OUT, "places", "_aliases.json"), JSON.stringify(
  Object.fromEntries(Object.entries(cityAliases).filter(([from, to]) => !cities.has(from) && cities.has(to)))));

for (const [l, rows] of Object.entries(causeRows)) {
  const inCity = {};
  for (const r of rows) inCity[slugify(r[2])] = (inCity[slugify(r[2])] ?? 0) + 1;
  const topCities = placeList.filter(([, slug]) => inCity[slug]).map(([name, slug]) => [name, slug, inCity[slug]])
    .sort((a, b) => b[2] - a[2]).slice(0, 24);
  await writeFile(join(OUT, "causes", `${l}.json`), JSON.stringify({
    letter: l, count: rows.length, topCities, top: rows.sort(byRevenue).slice(0, 300),
  }));
  hubURLs.push(causePath(l));
  files++;
}

const band = (n) => (!n ? "none" : n < 50000 ? "under50k" : n < 250000 ? "50k-250k" : n < 1e6 ? "250k-1m" : n < 1e7 ? "1m-10m" : "10m+");
const stats = { bands: {}, subsections: {}, decades: {} };
for (const r of index) {
  stats.bands[band(r[6])] = (stats.bands[band(r[6])] ?? 0) + 1;
  stats.subsections[r[5]] = (stats.subsections[r[5]] ?? 0) + 1;
  if (r[7]) { const d = `${Math.floor(r[7] / 10) * 10}s`; stats.decades[d] = (stats.decades[d] ?? 0) + 1; }
}
await writeFile(join(OUT, "hubs.json"), JSON.stringify({
  generated: meta.generated,
  total: index.length,
  charities: index.filter((r) => r[5] === "03").length,
  cityCount: placeList.length,
  causes: Object.fromEntries(Object.entries(causeRows).map(([l, rows]) => [l, rows.length])),
  topCities: [...placeList].sort((a, b) => b[2] - a[2]).slice(0, 30),
  largest: index.filter((r) => r[6] > 0).map(row).sort(byRevenue).slice(0, 100),
  ...stats,
}));
files += 2;

// ---- Sitemaps (static files; at most 45,000 URLs each) -------------------------------------
const lastmod = meta.generated.slice(0, 10);
const urlset = (paths) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
  paths.map((p) => `<url><loc>${SITE_ORIGIN}${encodeURI(p)}</loc><lastmod>${lastmod}</lastmod></url>`).join("\n")}\n</urlset>\n`;
const SITE_ROOT = ROOT;
await rm(join(SITE_ROOT, "sitemaps"), { recursive: true, force: true });
await mkdir(join(SITE_ROOT, "sitemaps"), { recursive: true });
const staticPages = ["/", "/about", "/membership", "/texas", "/cause",
  "/guides/how-to-check-a-texas-charity", "/guides/how-to-start-a-nonprofit-in-texas", "/guides/how-to-find-a-nonprofit-ein",
  "/guides/texas-nonprofit-statistics", "/guides/largest-nonprofits-in-texas"];
const sitemapFiles = ["pages.xml"];
await writeFile(join(SITE_ROOT, "sitemaps", "pages.xml"), urlset([...staticPages, ...hubURLs]));
const orgPaths = index.map((r) => orgPath(r[0], r[1]));
for (let i = 0; i * 45000 < orgPaths.length; i++) {
  const name = `orgs-${i + 1}.xml`;
  await writeFile(join(SITE_ROOT, "sitemaps", name), urlset(orgPaths.slice(i * 45000, (i + 1) * 45000)));
  sitemapFiles.push(name);
}
await writeFile(join(SITE_ROOT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
  sitemapFiles.map((f) => `<sitemap><loc>${SITE_ORIGIN}/sitemaps/${f}</loc><lastmod>${lastmod}</lastmod></sitemap>`).join("\n")}\n</sitemapindex>\n`);
files += sitemapFiles.length + 1;

console.log(`Wrote ${placeList.length} city hubs, ${Object.keys(causeRows).length} cause hubs, ${orgPaths.length + hubURLs.length + staticPages.length} sitemap URLs.`);
console.log(`Generated about ${files} data files (Cloudflare's free plan allows 20,000 static files in total).`);
if (files > 18000) console.warn("WARNING: close to Cloudflare's 20,000-file limit for static assets.");

await buildBadges();
