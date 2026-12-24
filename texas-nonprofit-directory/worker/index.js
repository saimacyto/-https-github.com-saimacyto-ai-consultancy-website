// SEO Worker for txnonprofit.com.
// Redirects www.txnonprofit.com to txnonprofit.com, and renders crawlable HTML for these routes (isSeoPath):
//   /nonprofit/{ein}-{slug}         one page per organization
//   /texas, /texas/{city}[?page=n]  city hubs
//   /texas/{city}/{cause}           city x cause hubs
//   /cause, /cause/{cause}          cause hubs
//   /guides/texas-nonprofit-statistics, /guides/largest-nonprofits-in-texas
//   /org.html?ein=X, /org?ein=X     301 to the profile URL
// Data comes from the static JSON files built by scripts/build-data.mjs, read through the ASSETS binding.
// Every other page is handed to the static assets; /assets/* and /data/* never run this Worker.

import { formatEIN, escapeHTML, nteeLabel, compactMoney, money, avatar, NTEE_MAJOR, SUBSECTION } from "../assets/codes.js";
import { profileHTML, autoDescription, profileFAQ } from "../assets/profile-view.js";
import {
  SITE_ORIGIN, slugify, orgPath, cityPath, causePath, cityCausePath, CAUSE_SLUGS, CAUSE_BY_SLUG,
  causeLetter, R, CITY_PAGE_SIZE,
} from "../assets/seo.js";

const esc = escapeHTML;
const SITE = "TX Nonprofits";
const TTL = 86400;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // One address per page for search engines: www.txnonprofit.com/x -> txnonprofit.com/x.
    if (url.hostname.startsWith("www.")) {
      url.hostname = url.hostname.slice(4);
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    // Everything except the SEO routes is a static file (keeps html_handling, e.g. /about.html -> /about).
    if (!isSeoPath(url.pathname)) return env.ASSETS.fetch(request);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });

    const cache = caches.default;
    const key = new Request(url.toString(), { method: "GET" });
    const hit = await cache.match(key);
    if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;

    let res;
    try {
      res = await route(url, env);
    } catch (err) {
      console.error(err);
      res = html(page({ title: "Something went wrong", description: "", canonical: null, robots: "noindex",
        body: `<div class="wrap" style="padding:48px 0"><div class="empty"><b>Something went wrong loading this page.</b><a href="/">Back to the directory</a></div></div>` }), 500, 0);
    }
    if (res.status === 200 || res.status === 301 || res.status === 404) ctx.waitUntil(cache.put(key, res.clone()));
    return request.method === "HEAD" ? new Response(null, res) : res;
  },
};

// ---------- routing ----------

const SEO_EXACT = new Set(["/texas", "/cause", "/org.html", "/org",
  "/guides/texas-nonprofit-statistics", "/guides/largest-nonprofits-in-texas"]);

function isSeoPath(pathname) {
  const p = pathname.replace(/\/+$/, "") || "/";
  return SEO_EXACT.has(p) || /^\/(nonprofit|texas|cause)\/./.test(p);
}

async function route(url, env) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const data = (p) => getJSON(env, url, p);
  let m;

  if (path === "/org.html" || path === "/org") {
    const ein = (url.searchParams.get("ein") ?? "").replace(/\D/g, "").padStart(9, "0");
    const org = /^\d{9}$/.test(ein) ? await loadOrg(data, ein) : null;
    return org ? redirect(url, orgPath(org.ein, org.name)) : notFound(`No Texas organization found with EIN ${esc(formatEIN(ein))}.`);
  }
  if ((m = path.match(/^\/nonprofit\/(\d{9})(?:-([a-z0-9-]*))?$/))) return profile(url, data, m[1], m[2] ?? "");
  if (path === "/texas") return allCities(data);
  if ((m = path.match(/^\/texas\/([a-z0-9-]+)$/))) return cityHub(url, data, m[1]);
  if ((m = path.match(/^\/texas\/([a-z0-9-]+)\/([a-z0-9-]+)$/))) return cityCauseHub(url, data, m[1], m[2]);
  if (path === "/cause") return allCauses(data);
  if ((m = path.match(/^\/cause\/([a-z0-9-]+)$/))) return causeHub(data, m[1]);
  if (path === "/guides/texas-nonprofit-statistics") return statsGuide(data);
  if (path === "/guides/largest-nonprofits-in-texas") return largestGuide(data);
  return notFound();
}

// ---------- pages ----------

async function profile(url, data, ein, slug) {
  const org = await loadOrg(data, ein);
  if (!org) return notFound(`No Texas organization found with EIN ${esc(formatEIN(ein))}.`);
  const canonicalPath = orgPath(org.ein, org.name);
  if (url.pathname !== canonicalPath) return redirect(url, canonicalPath);

  const [verified, similarRows] = await Promise.all([data("/data/verified.json"), similar(data, org)]);
  const v = verified?.[ein];
  const letter = causeLetter(org.ntee);
  const title = `${org.name} – ${org.city}, TX | EIN ${formatEIN(ein)}`;
  const facts = [
    `${org.subsection === "03" ? "501(c)(3) charity" : `${(SUBSECTION[org.subsection] ?? "Tax-exempt").split(" ")[0]} tax-exempt organization`} in ${org.city}, Texas`,
    org.ruling && org.ruling !== "000000" ? `IRS-recognized since ${org.ruling.slice(0, 4)}` : "",
    org.revenue ? `${compactMoney(org.revenue)} revenue` : "",
  ].filter(Boolean).join(", ");
  const description = `${org.name}: ${facts}. EIN ${formatEIN(ein)}. See tax-exempt status, finances, contact details and transparency.`;

  const address = { "@type": "PostalAddress", addressLocality: org.city, addressRegion: "TX", postalCode: org.zip, addressCountry: "US" };
  if (org.street) address.streetAddress = org.street;
  const ngo = {
    "@context": "https://schema.org", "@type": "NGO", "@id": `${SITE_ORIGIN}${canonicalPath}#org`,
    name: org.name, url: `${SITE_ORIGIN}${canonicalPath}`, taxID: formatEIN(ein), address,
    description: autoDescription(org),
  };
  if (org.subsection === "03") ngo.nonprofitStatus = "Nonprofit501c3";
  if (org.sortName && org.sortName.toLowerCase() !== org.name.toLowerCase()) ngo.alternateName = org.sortName;
  if (v?.website && /^https?:\/\//.test(v.website)) ngo.sameAs = [v.website];

  return html(page({
    title, description, canonical: canonicalPath, ogType: "profile",
    jsonld: [ngo, faqPage(profileFAQ(org)), breadcrumbs([["Texas", "/texas"], [org.city, cityPath(org.city)], [org.name, canonicalPath]])],
    body: `<main id="profile" style="padding:0">${profileHTML(org, v, { similarRows })}</main>`,
    scripts: ["/assets/profile.js"],
  }));
}

async function allCities(data) {
  const all = (await data("/data/places/_all.json")) ?? [];
  const groups = {};
  for (const [name, slug, count] of [...all].sort((a, b) => a[0].localeCompare(b[0]))) {
    const k = /[A-Z]/i.test(name[0]) ? name[0].toUpperCase() : "#";
    (groups[k] ??= []).push(`<li><a href="/texas/${slug}">${esc(name)}</a> <span class="muted">${count.toLocaleString("en-US")}</span></li>`);
  }
  const top = [...all].sort((a, b) => b[2] - a[2]).slice(0, 24);
  const body = `
    ${hero("Nonprofits by Texas city", `Browse ${all.reduce((s, c) => s + c[2], 0).toLocaleString("en-US")} IRS-recognized tax-exempt organizations across ${all.length.toLocaleString("en-US")} Texas cities and towns.`, [["Home", "/"], ["Texas", null]])}
    <div class="wrap hub">
      <section class="panel"><h2>Largest cities</h2><div class="tile-grid">${top.map(([n, s, c]) => `<a class="tile" href="/texas/${s}"><b>${esc(n)}</b><span>${c.toLocaleString("en-US")} nonprofits</span></a>`).join("")}</div></section>
      <section class="panel"><h2>All cities A–Z</h2>${Object.entries(groups).map(([k, items]) => `<h3 id="letter-${esc(k)}">${esc(k)}</h3><ul class="city-list">${items.join("")}</ul>`).join("")}</section>
    </div>`;
  return html(page({
    title: "Texas Nonprofits by City: Every Charity in Every Texas Town",
    description: `Find nonprofits and charities in any Texas city. ${all.length.toLocaleString("en-US")} cities from Houston, Dallas and San Antonio to small towns, with IRS status and finances.`,
    canonical: "/texas", jsonld: [breadcrumbs([["Texas", "/texas"]])], body,
  }));
}

async function cityHub(url, data, slug) {
  const place = await data(`/data/places/${slug}.json`);
  if (!place) {
    const to = (await data("/data/places/_aliases.json"))?.[slug];
    return to ? redirect(url, `/texas/${to}`) : notFound("We couldn't find that Texas city.");
  }
  const n = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  if (n > place.pages) return notFound("That page of results doesn't exist.");
  if (url.searchParams.has("page") && (n === 1 || url.search !== `?page=${n}`)) return redirect(url, n === 1 ? `/texas/${slug}` : `/texas/${slug}?page=${n}`);
  const rows = (await data(`/data/places/${slug}/p${n}.json`)) ?? [];
  const canonical = n === 1 ? `/texas/${slug}` : `/texas/${slug}?page=${n}`;
  const city = place.name;
  const causes = Object.entries(place.causes ?? {}).filter(([l]) => CAUSE_SLUGS[l]).sort((a, b) => b[1] - a[1]);
  const first = (n - 1) * CITY_PAGE_SIZE + 1;

  const body = `
    ${hero(`Nonprofits in ${city}, Texas`, `${place.count.toLocaleString("en-US")} IRS-recognized tax-exempt organizations are based in ${esc(city)}, TX. Browse them by cause, see the largest by revenue, or search the full list.`, [["Home", "/"], ["Texas", "/texas"], [city, null]])}
    <div class="wrap hub">
      ${causes.length ? `<section class="panel"><h2>${esc(city)} nonprofits by cause</h2><div class="tile-grid">${causes.map(([l, c]) =>
        `<a class="tile" href="${place.cityCauses?.includes(l) ? cityCausePath(city, l) : causePath(l)}"><b>${esc(NTEE_MAJOR[l])}</b><span>${c.toLocaleString("en-US")} in ${esc(city)}</span></a>`).join("")}</div></section>` : ""}
      ${n === 1 && place.top?.length ? `<section class="panel"><h2>Largest nonprofits in ${esc(city)}</h2>${orgList(place.top)}</section>` : ""}
      <section class="panel"><h2>All nonprofits in ${esc(city)}, A–Z${place.pages > 1 ? ` <small class="muted">(${first.toLocaleString("en-US")}–${(first + rows.length - 1).toLocaleString("en-US")} of ${place.count.toLocaleString("en-US")})</small>` : ""}</h2>
        ${orgList(rows, { compact: true })}
        ${pager(`/texas/${slug}`, n, place.pages)}
      </section>
      <p class="muted"><a href="/search?q=${encodeURIComponent(city)}">Search and filter all ${esc(city)} nonprofits →</a></p>
    </div>`;
  return html(page({
    title: `Nonprofits in ${city}, TX (${place.count.toLocaleString("en-US")} Organizations)${n > 1 ? ` – Page ${n}` : ""}`,
    description: `Browse ${place.count.toLocaleString("en-US")} nonprofits and charities in ${city}, Texas${causes.length ? `, including ${causes.slice(0, 3).map(([l]) => NTEE_MAJOR[l].toLowerCase()).join(", ")}` : ""}. Check IRS status, EIN, revenue and contact details.`,
    canonical,
    jsonld: [breadcrumbs([["Texas", "/texas"], [city, `/texas/${slug}`]]), itemList(n === 1 ? place.top : rows)],
    body,
    prev: n > 1 ? (n === 2 ? `/texas/${slug}` : `/texas/${slug}?page=${n - 1}`) : null,
    next: n < place.pages ? `/texas/${slug}?page=${n + 1}` : null,
  }));
}

async function cityCauseHub(url, data, citySlug, causeSlug) {
  const letter = CAUSE_BY_SLUG[causeSlug];
  const place = letter ? await data(`/data/places/${citySlug}.json`) : null;
  if (!place && letter) {
    const to = (await data("/data/places/_aliases.json"))?.[citySlug];
    if (to) return redirect(url, `/texas/${to}/${causeSlug}`);
  }
  if (!place || !place.cityCauses?.includes(letter)) return notFound("We couldn't find that city and cause.");
  const rows = (await data(`/data/places/${citySlug}/c-${letter}.json`)) ?? [];
  const city = place.name;
  const cause = NTEE_MAJOR[letter];
  const count = place.causes[letter];
  const others = place.cityCauses.filter((l) => l !== letter);
  const body = `
    ${hero(`${cause} nonprofits in ${city}, TX`, `${count.toLocaleString("en-US")} tax-exempt organizations in ${esc(city)}, Texas are classified under ${esc(cause.toLowerCase())}.${rows.length < count ? ` The ${rows.length} largest by revenue are listed below.` : ""}`, [["Home", "/"], ["Texas", "/texas"], [city, `/texas/${citySlug}`], [cause, null]])}
    <div class="wrap hub">
      <section class="panel"><h2>${esc(cause)} organizations in ${esc(city)}</h2>${orgList(rows)}</section>
      ${others.length ? `<section class="panel"><h2>Other causes in ${esc(city)}</h2><div class="chips">${others.map((l) => `<a class="chip" href="${cityCausePath(city, l)}">${esc(NTEE_MAJOR[l])}</a>`).join("")}</div></section>` : ""}
      <p class="muted"><a href="${causePath(letter)}">${esc(cause)} nonprofits across Texas →</a> · <a href="/texas/${citySlug}">All nonprofits in ${esc(city)} →</a></p>
    </div>`;
  return html(page({
    title: `${cause} Nonprofits in ${city}, TX (${count.toLocaleString("en-US")})`,
    description: `Find ${count.toLocaleString("en-US")} ${cause.toLowerCase()} nonprofits and charities in ${city}, Texas. Compare revenue, IRS status and EINs, and see which are tax-deductible.`,
    canonical: `/texas/${citySlug}/${causeSlug}`,
    jsonld: [breadcrumbs([["Texas", "/texas"], [city, `/texas/${citySlug}`], [cause, `/texas/${citySlug}/${causeSlug}`]]), itemList(rows)],
    body,
  }));
}

async function allCauses(data) {
  const hubs = await data("/data/hubs.json");
  const causes = Object.entries(hubs?.causes ?? {}).filter(([l]) => CAUSE_SLUGS[l]).sort((a, b) => b[1] - a[1]);
  const body = `
    ${hero("Texas nonprofits by cause", "Every Texas tax-exempt organization grouped by its IRS cause classification (NTEE major group).", [["Home", "/"], ["Causes", null]])}
    <div class="wrap hub"><section class="panel"><div class="tile-grid">${causes.map(([l, c]) =>
      `<a class="tile" href="${causePath(l)}"><b>${esc(NTEE_MAJOR[l])}</b><span>${c.toLocaleString("en-US")} organizations</span></a>`).join("")}</div></section></div>`;
  return html(page({
    title: "Texas Nonprofits by Cause: Health, Education, Food, Housing & More",
    description: "Browse Texas charities by cause: health care, education, food banks, housing, animals, arts, religion, youth development and more, with counts and the largest organizations in each.",
    canonical: "/cause", jsonld: [breadcrumbs([["Causes", "/cause"]])], body,
  }));
}

async function causeHub(data, slug) {
  const letter = CAUSE_BY_SLUG[slug];
  const c = letter ? await data(`/data/causes/${letter}.json`) : null;
  if (!c) return notFound("We couldn't find that cause.");
  const cause = NTEE_MAJOR[letter];
  const body = `
    ${hero(`${cause} nonprofits in Texas`, `${c.count.toLocaleString("en-US")} Texas tax-exempt organizations are classified under ${esc(cause.toLowerCase())}. See the cities with the most, and the largest organizations by revenue.`, [["Home", "/"], ["Causes", "/cause"], [cause, null]])}
    <div class="wrap hub">
      <section class="panel"><h2>Top Texas cities for ${esc(cause.toLowerCase())}</h2><div class="tile-grid">${c.topCities.map(([n, s, k]) =>
        `<a class="tile" href="/texas/${s}"><b>${esc(n)}</b><span>${k.toLocaleString("en-US")} organizations</span></a>`).join("")}</div></section>
      <section class="panel"><h2>Largest ${esc(cause.toLowerCase())} nonprofits in Texas</h2>${orgList(c.top)}</section>
      <p class="muted"><a href="/cause">All causes →</a></p>
    </div>`;
  return html(page({
    title: `${cause} Nonprofits in Texas (${c.count.toLocaleString("en-US")} Organizations)`,
    description: `Explore ${c.count.toLocaleString("en-US")} ${cause.toLowerCase()} nonprofits in Texas. See the largest by revenue, top cities, IRS status and EINs.`,
    canonical: causePath(letter),
    jsonld: [breadcrumbs([["Causes", "/cause"], [cause, causePath(letter)]]), itemList(c.top)],
    body,
  }));
}

const BAND_LABELS = { none: "No revenue reported", under50k: "Under $50K", "50k-250k": "$50K–$250K", "250k-1m": "$250K–$1M", "1m-10m": "$1M–$10M", "10m+": "$10M or more" };

async function statsGuide(data) {
  const h = await data("/data/hubs.json");
  if (!h) return notFound();
  const year = h.generated.slice(0, 4);
  const asOf = new Date(h.generated).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const pct = (n) => `${((100 * n) / h.total).toFixed(1)}%`;
  const table = (head, rows) => `<div class="table-wrap"><table class="data-table"><thead><tr>${head.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const causes = Object.entries(h.causes).sort((a, b) => b[1] - a[1]);
  const bandOrder = Object.keys(BAND_LABELS).filter((k) => h.bands[k] != null);
  const subs = Object.entries(h.subsections).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const decades = Object.entries(h.decades).sort((a, b) => a[0].localeCompare(b[0]));
  const body = `
    ${hero(`Texas nonprofit statistics (${year})`, `How many nonprofits are in Texas, where they are, what they work on and how big they are. Based on IRS records updated ${asOf}.`, [["Home", "/"], ["Guides", null], ["Texas nonprofit statistics", null]])}
    <div class="wrap hub prose">
      <section class="panel">
        <h2>Key numbers</h2>
        <ul>
          <li><b>${h.total.toLocaleString("en-US")}</b> IRS-recognized tax-exempt organizations are based in Texas.</li>
          <li><b>${h.charities.toLocaleString("en-US")}</b> (${pct(h.charities)}) are 501(c)(3) public charities or private foundations.</li>
          <li>They are spread across <b>${h.cityCount.toLocaleString("en-US")}</b> Texas cities and towns.</li>
          <li>The city with the most nonprofits is <a href="/texas/${h.topCities[0]?.[1]}">${esc(h.topCities[0]?.[0] ?? "")}</a>, with ${(h.topCities[0]?.[2] ?? 0).toLocaleString("en-US")}.</li>
        </ul>
      </section>
      <section class="panel"><h2>Texas cities with the most nonprofits</h2>${table(["City", "Nonprofits"], h.topCities.map(([n, s, c]) => [`<a href="/texas/${s}">${esc(n)}</a>`, c.toLocaleString("en-US")]))}</section>
      <section class="panel"><h2>Texas nonprofits by cause</h2>${table(["Cause (NTEE group)", "Organizations", "Share"], causes.map(([l, c]) => [CAUSE_SLUGS[l] ? `<a href="${causePath(l)}">${esc(NTEE_MAJOR[l])}</a>` : esc(NTEE_MAJOR[l] ?? "Not classified"), c.toLocaleString("en-US"), pct(c)]))}</section>
      <section class="panel"><h2>By annual revenue</h2>${table(["Revenue", "Organizations", "Share"], bandOrder.map((k) => [BAND_LABELS[k], h.bands[k].toLocaleString("en-US"), pct(h.bands[k])]))}
        <p class="muted">Most small organizations file Form 990-N (the e-Postcard) and report no revenue figure to the IRS.</p></section>
      <section class="panel"><h2>By type of tax exemption</h2>${table(["IRS subsection", "Organizations"], subs.map(([k, c]) => [esc(SUBSECTION[k] ?? `Code ${k}`), c.toLocaleString("en-US")]))}</section>
      <section class="panel"><h2>When they were recognized</h2>${table(["Decade of IRS ruling", "Organizations"], decades.map(([d, c]) => [esc(d), c.toLocaleString("en-US")]))}</section>
      <section class="panel"><h2>About this data</h2><p>Figures come from the IRS Exempt Organizations Business Master File for Texas, rebuilt regularly. Cite as: “TX Nonprofits, Texas nonprofit statistics, ${asOf}, ${SITE_ORIGIN}/guides/texas-nonprofit-statistics”. See <a href="/about">About the data</a>.</p></section>
    </div>`;
  return html(page({
    title: `Texas Nonprofit Statistics ${year}: How Many Nonprofits Are in Texas?`,
    description: `Texas has ${h.total.toLocaleString("en-US")} IRS-recognized nonprofits, including ${h.charities.toLocaleString("en-US")} 501(c)(3) charities. See counts by city, cause, revenue and type, updated ${asOf}.`,
    canonical: "/guides/texas-nonprofit-statistics", ogType: "article",
    jsonld: [article("Texas nonprofit statistics", "/guides/texas-nonprofit-statistics", h.generated),
      { "@context": "https://schema.org", "@type": "Dataset", name: `Texas nonprofit statistics ${year}`, url: `${SITE_ORIGIN}/guides/texas-nonprofit-statistics`,
        description: "Counts of IRS-recognized Texas tax-exempt organizations by city, cause, revenue band, subsection and ruling decade.",
        creator: { "@type": "Organization", name: SITE, url: `${SITE_ORIGIN}/` }, spatialCoverage: "Texas, United States", dateModified: h.generated,
        isBasedOn: "https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf" }],
    body,
  }));
}

async function largestGuide(data) {
  const h = await data("/data/hubs.json");
  if (!h) return notFound();
  const year = h.generated.slice(0, 4);
  const rows = h.largest.map((r, i) => `<tr><td>${i + 1}</td><td><a href="${orgPath(r[R.EIN], r[R.NAME])}">${esc(r[R.NAME])}</a></td><td><a href="${cityPath(r[R.CITY])}">${esc(r[R.CITY])}</a></td><td>${esc(nteeLabel(r[R.NTEE]))}</td><td>${money(r[R.REV])}</td></tr>`).join("");
  const body = `
    ${hero(`Largest nonprofits in Texas (${year})`, `The ${h.largest.length} Texas tax-exempt organizations with the highest annual revenue reported to the IRS.`, [["Home", "/"], ["Guides", null], ["Largest nonprofits in Texas", null]])}
    <div class="wrap hub prose">
      <section class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Organization</th><th>City</th><th>Cause</th><th>Revenue</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted">Revenue is the most recent total reported on Form 990 in the IRS Business Master File. Hospitals, universities and health systems lead because their patient and tuition income counts as revenue.</p></section>
      <p class="muted"><a href="/guides/texas-nonprofit-statistics">Texas nonprofit statistics →</a></p>
    </div>`;
  return html(page({
    title: `Largest Nonprofits in Texas ${year}: Top ${h.largest.length} by Revenue`,
    description: `The ${h.largest.length} biggest Texas nonprofits ranked by annual revenue, led by ${h.largest.slice(0, 3).map((r) => r[R.NAME]).join(", ")}.`,
    canonical: "/guides/largest-nonprofits-in-texas", ogType: "article",
    jsonld: [article("Largest nonprofits in Texas", "/guides/largest-nonprofits-in-texas", h.generated), itemList(h.largest)],
    body,
  }));
}

// ---------- data ----------

async function getJSON(env, url, path) {
  const res = await env.ASSETS.fetch(new Request(new URL(path, url.origin)));
  if (!res.ok) return null;
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("json")) return null;
  return res.json();
}

async function loadOrg(data, ein) {
  const shard = await data(`/data/orgs/${ein.slice(0, 3)}.json`);
  return shard?.[ein] ?? null;
}

async function similar(data, o) {
  const city = slugify(o.city);
  const letter = causeLetter(o.ntee);
  const place = await data(`/data/places/${city}.json`);
  if (!place) return [];
  const same = letter && place.cityCauses?.includes(letter) ? await data(`/data/places/${city}/c-${letter}.json`) : null;
  return same?.length > 1 ? same : place.top;
}

// ---------- markup ----------

function orgList(rows, { compact = false } = {}) {
  if (!rows?.length) return `<p class="muted">No organizations listed.</p>`;
  return `<ul class="org-list${compact ? " compact" : ""}">${rows.map((r) =>
    `<li><a href="${orgPath(r[R.EIN], r[R.NAME])}">${compact ? "" : avatar(r[R.NAME], r[R.NTEE], "sm")}<span><b>${esc(r[R.NAME])}</b><span>${esc(r[R.CITY])} · ${esc(nteeLabel(r[R.NTEE]))}${r[R.REV] ? ` · ${compactMoney(r[R.REV])} revenue` : ""}</span></span></a></li>`).join("")}</ul>`;
}

function pager(base, n, pages) {
  if (pages <= 1) return "";
  const href = (p) => (p === 1 ? base : `${base}?page=${p}`);
  const nums = new Set([1, pages, n - 2, n - 1, n, n + 1, n + 2].filter((p) => p >= 1 && p <= pages));
  let last = 0;
  const items = [...nums].sort((a, b) => a - b).map((p) => {
    const gap = p - last > 1 ? `<span class="muted">…</span>` : "";
    last = p;
    return gap + (p === n ? `<span aria-current="page"><b>${p}</b></span>` : `<a href="${href(p)}">${p}</a>`);
  });
  return `<nav class="pager" aria-label="Pages">${n > 1 ? `<a href="${href(n - 1)}" rel="prev">← Previous</a>` : ""}${items.join("")}${n < pages ? `<a href="${href(n + 1)}" rel="next">Next →</a>` : ""}</nav>`;
}

function hero(h1, lede, crumbs) {
  return `<section class="page-hero hub-hero"><div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb">${crumbs.map(([t, href]) => (href ? `<a href="${href}">${esc(t)}</a>` : `<span>${esc(t)}</span>`)).join(" / ")}</nav>
    <h1>${esc(h1)}</h1><p>${lede}</p></div></section>`;
}

const faqPage = (items) => ({
  "@context": "https://schema.org", "@type": "FAQPage",
  mainEntity: items.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
});
const breadcrumbs = (items) => ({
  "@context": "https://schema.org", "@type": "BreadcrumbList",
  itemListElement: [["Home", "/"], ...items].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE_ORIGIN}${path}` })),
});

const itemList = (rows) => ({
  "@context": "https://schema.org", "@type": "ItemList",
  itemListElement: (rows ?? []).slice(0, 50).map((r, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE_ORIGIN}${orgPath(r[R.EIN], r[R.NAME])}`, name: r[R.NAME] })),
});

const article = (headline, path, modified) => ({
  "@context": "https://schema.org", "@type": "Article", headline, url: `${SITE_ORIGIN}${path}`, dateModified: modified,
  author: { "@type": "Organization", name: SITE, url: `${SITE_ORIGIN}/` },
  publisher: { "@type": "Organization", name: SITE, url: `${SITE_ORIGIN}/` },
});

// JSON inside <script> must not be able to close the tag.
const ldJSON = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

function page({ title, description, canonical, jsonld = [], body, scripts = [], robots = "", ogType = "website", prev = null, next = null }) {
  const full = `${title} | ${SITE}`;
  const url = canonical ? `${SITE_ORIGIN}${canonical}` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(full)}</title>
  ${description ? `<meta name="description" content="${esc(description)}">` : ""}
  ${robots ? `<meta name="robots" content="${robots}">` : ""}
  ${url ? `<link rel="canonical" href="${esc(url)}">` : ""}
  ${prev ? `<link rel="prev" href="${esc(SITE_ORIGIN + prev)}">` : ""}
  ${next ? `<link rel="next" href="${esc(SITE_ORIGIN + next)}">` : ""}
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="${SITE}">
  <meta property="og:title" content="${esc(title)}">
  ${description ? `<meta property="og:description" content="${esc(description)}">` : ""}
  ${url ? `<meta property="og:url" content="${esc(url)}">` : ""}
  <meta name="twitter:card" content="summary">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z%27 fill=%27%23c2532f%27/%3E%3C/svg%3E">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:opsz,wght@8..60,400;8..60,500;8..60,600&family=Inter:wght@400;500;600;700;800&display=swap">
  <link rel="stylesheet" href="/assets/styles.css">
  ${jsonld.map((o) => `<script type="application/ld+json">${ldJSON(o)}</script>`).join("\n  ")}
</head>
<body>
  <header id="site-header"><div class="wrap header-row"><a class="brand" href="/">${SITE}</a><nav class="main-nav" aria-label="Main"><a href="/">Dashboard</a><a href="/search">Search</a><a href="/texas">Cities</a><a href="/cause">Causes</a><a href="/about">About</a></nav></div></header>
  <div id="notice" class="notice" hidden><div class="wrap"></div></div>
  ${body.startsWith("<main") ? body : `<main id="main" style="padding:0">${body}</main>`}
  <footer id="site-footer"><div class="wrap"><a href="/texas">Nonprofits by Texas city</a> · <a href="/cause">Browse by cause</a> · <a href="/guides/texas-nonprofit-statistics">Texas nonprofit statistics</a> · <a href="/guides/largest-nonprofits-in-texas">Largest nonprofits in Texas</a> · <a href="/about">About the data</a></div></footer>
  <script type="module" src="/assets/layout.js"></script>
  ${scripts.map((s) => `<script type="module" src="${s}"></script>`).join("\n  ")}
</body>
</html>`;
}

function html(body, status = 200, ttl = TTL) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": ttl ? `public, max-age=${ttl}` : "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}

function redirect(url, path) {
  return new Response(null, { status: 301, headers: { Location: new URL(path, url.origin).toString(), "Cache-Control": `public, max-age=${TTL}` } });
}

function notFound(message = "We couldn't find that page.") {
  return html(page({
    title: "Page not found", description: "", canonical: null, robots: "noindex",
    body: `<div class="wrap" style="padding:48px 0"><div class="empty"><b>${message}</b><a href="/">Search the directory</a> · <a href="/texas">Browse by city</a></div></div>`,
  }), 404, 3600);
}
