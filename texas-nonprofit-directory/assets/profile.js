// Profile page. The Worker serves /nonprofit/{ein}-{slug} already rendered (see worker/index.js);
// this script renders the same markup again in the browser and wires up save and share.
import { formatEIN, escapeHTML } from "./codes.js";
import { loadOrg, loadSimilar, showSampleNotice } from "./data.js";
import { loadVerified } from "./tiers.js";
import { saveButton, toggleOrg, savedReady } from "./saved.js";
import { profileHTML } from "./profile-view.js";


const root = document.getElementById("profile");
const fromPath = location.pathname.match(/^\/nonprofit\/(\d{9})/);
const ein = (fromPath?.[1] ?? new URLSearchParams(location.search).get("ein") ?? "").replace(/\D/g, "").padStart(9, "0");

function render(o, v, similarRows) {
  document.title = `${o.name} – ${o.city}, TX | EIN ${formatEIN(o.ein)} | TX Nonprofits`;
  root.innerHTML = profileHTML(o, v, { similarRows, saveButtonHTML: saveButton(o.ein, "on-dark") });

  root.querySelector("[data-save]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    let saved;
    try { saved = await toggleOrg(o); } catch (err) { toast(err.message); return; }
    if (saved === null) return;
    btn.setAttribute("aria-pressed", saved);
    btn.setAttribute("aria-label", saved ? "Remove from saved" : "Save organization");
    toast(saved ? "Saved — see it under Saved" : "Removed from saved");
  });
  document.getElementById("share").addEventListener("click", async () => {
    const data = { title: o.name, url: location.href };
    if (navigator.share) { try { await navigator.share(data); } catch { /* dismissed */ } return; }
    try { await navigator.clipboard.writeText(location.href); toast("Link copied"); } catch { toast("Copy the address bar to share"); }
  });
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 1800);
}

showSampleNotice();
const [org, verified] = /^\d{9}$/.test(ein) ? await Promise.all([loadOrg(ein), loadVerified(), savedReady]) : [null, {}];
if (org) {
  render(org, verified[ein], await loadSimilar(org));
} else {
  root.innerHTML = `<div class="wrap" style="padding-top:48px"><div class="empty"><b>No Texas organization found with EIN ${escapeHTML(formatEIN(ein))}.</b><a href="/">Back to search</a></div></div>`;
}
