// Shared header and footer, injected into every page.
import { CONFIG } from "./config.js";
import { myProfile, loginURL, signOut } from "./auth.js";

// Current page as "/" or "/search" (Cloudflare serves "/search.html" at "/search").
const page = "/" + location.pathname.split("/").pop().replace(/\.html$/, "").replace(/^index$/, "");
const ICONS = {
  home: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/></svg>',
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  saved: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  star: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z"/></svg>',
  info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
};
const link = (href, icon, label) =>
  `<a href="${href}"${page === href ? ' aria-current="page"' : ""}>${ICONS[icon]}${label}</a>`;
export const brand = `<span class="mark"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z" fill="currentColor"/></svg></span>
  <span><span class="name">TX<i>Nonprofits</i>.</span><small>Texas nonprofit directory</small></span>`;

document.getElementById("site-header").innerHTML = `
  <div class="wrap header-row">
    <a class="brand" href="/" aria-label="${CONFIG.siteName} home">${brand}</a>
    <nav class="main-nav" aria-label="Main">
      ${link("/", "home", "Dashboard")}
      ${link("/search", "search", "Search")}
      ${link("/saved", "saved", "Saved")}
      ${link("/membership", "star", "Stars &amp; plans")}
      ${link("/about", "info", "About")}
    </nav>
    <div class="account" id="account"><a class="btn btn-small" href="/claim">Claim your nonprofit</a></div>
  </div>`;
document.querySelector("#site-header .mark").style.color = "var(--gold)";

// Account menu: "Sign in" for visitors, a name menu for members.
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
myProfile().then((me) => {
  const box = document.getElementById("account");
  if (!me) {
    if (page !== "/login") box.insertAdjacentHTML("afterbegin", `<a class="sign-in" href="${loginURL()}">Sign in</a>`);
    return;
  }
  box.innerHTML = `<details class="account-menu">
    <summary aria-label="Account menu"><span class="initial" aria-hidden="true">${esc(me.display_name[0].toUpperCase())}</span><span class="who">${esc(me.display_name)}</span></summary>
    <div class="menu">
      <div class="menu-head"><b>${esc(me.display_name)}</b><span>${esc(me.email)}</span></div>
      <a href="/">My dashboard</a>
      <a href="/saved">Saved &amp; claims</a>
      <a href="/claim">Claim a nonprofit</a>
      ${me.is_admin ? '<a href="/admin">Review claims (admin)</a>' : ""}
      <button type="button" id="sign-out">Sign out</button>
    </div></details>`;
  document.getElementById("sign-out").addEventListener("click", signOut);
});

document.getElementById("site-footer").innerHTML = `
  <div class="wrap footer-grid">
    <div>
      <a class="brand" href="/">${brand}</a>
      <p>Every IRS-recognized tax-exempt organization in Texas, searchable in one place. Home of the TXVerified Transparency Stars. Independent: not affiliated with the State of Texas or the IRS. Listing is not an endorsement.</p>
    </div>
    <div>
      <h4>Explore</h4>
      <a href="/search">Search organizations</a>
      <a href="/cause">Browse by cause</a>
      <a href="/texas">Nonprofits by Texas city</a>
      <a href="/saved">Saved organizations</a>
    </div>
    <div>
      <h4>For nonprofits</h4>
      <a href="/claim">Claim your profile</a>
      <a href="/membership#stars">Transparency Stars</a>
      <a href="/membership#plans">Membership plans</a>
      <a href="/membership#data-plans">Data plans for funders</a>
    </div>
    <div>
      <h4>Data</h4>
      <a href="/about">About the data</a>
      <a href="/guides/how-to-check-a-texas-charity">Check a Texas charity</a>
      <a href="/guides/how-to-find-a-nonprofit-ein">Find a nonprofit's EIN</a>
      <a href="/guides/how-to-start-a-nonprofit-in-texas">Start a Texas nonprofit</a>
      <a href="/guides/texas-nonprofit-statistics">Texas nonprofit statistics</a>
      <a href="/guides/largest-nonprofits-in-texas">Largest Texas nonprofits</a>
      <a href="https://apps.irs.gov/app/eos/" target="_blank" rel="noopener">IRS exempt org search ↗</a>
    </div>
  </div>
  <div class="wrap footer-base"><span>Source: IRS Exempt Organizations Business Master File</span><span>© ${new Date().getFullYear()} ${CONFIG.siteName}</span></div>`;
document.querySelector("#site-footer .mark").style.color = "var(--navy)";

// Point search engines at the main domain, whichever address this copy is served from.
// Pages rendered by the Worker already carry their own canonical link.
if (!document.querySelector('link[rel="canonical"]')) {
  const canonical = document.createElement("link");
  canonical.rel = "canonical";
  canonical.href = new URL(page, CONFIG.siteUrl).href;
  document.head.append(canonical);
}
