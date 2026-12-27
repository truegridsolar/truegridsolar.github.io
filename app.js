/* TrueGrid Solar & Storage — shared app logic (quote builder, calculator, installers, admin) */
(function () {
  "use strict";
  var D = window.TG_DATA;
  if (!D) return;
  var KEYS = D.KEYS;

  /* ---------- storage ---------- */
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function merge(base, over) {
    var out = clone(base);
    if (!over || typeof over !== "object") return out;
    Object.keys(over).forEach(function (k) {
      if (over[k] && typeof over[k] === "object" && !Array.isArray(over[k]) && out[k] && typeof out[k] === "object") out[k] = merge(out[k], over[k]);
      else if (over[k] !== undefined) out[k] = over[k];
    });
    return out;
  }
  function getSettings() { return merge(D.DEFAULTS, load(KEYS.settings, null)); }
  function saveSettings(s) { return save(KEYS.settings, s); }
  function getQuotes() {
    var q = load(KEYS.quotes, null);
    if (!Array.isArray(q)) { q = clone(D.SEED_QUOTES); save(KEYS.quotes, q); }
    return q;
  }
  function saveQuotes(q) { return save(KEYS.quotes, q); }
  function getInstallers() {
    var i = load(KEYS.installers, null);
    if (!Array.isArray(i)) { i = clone(D.SEED_INSTALLERS); save(KEYS.installers, i); }
    return i;
  }
  function saveInstallers(i) { return save(KEYS.installers, i); }

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    n = Math.round(Number(n) || 0);
    return (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-AU");
  }
  function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : (d || 0); }
  function toast(msg) {
    var t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove("show"); }, 2400);
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast(okMsg || "Copied"); } catch (e) { toast("Copy failed — select the text manually"); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(okMsg || "Copied"); }, fallback);
    else fallback();
  }
  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso); if (isNaN(d)) return iso;
    return d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
  }
  function nextQuoteRef(quotes) {
    var max = 1000;
    quotes.forEach(function (q) { var m = /^TG-(\d+)$/.exec(q.ref || ""); if (m) max = Math.max(max, parseInt(m[1], 10)); });
    return "TG-" + (max + 1);
  }
  function nextInstallerRef(list) {
    var max = 0;
    list.forEach(function (i) { var m = /^INST-(\d+)$/.exec(i.ref || ""); if (m) max = Math.max(max, parseInt(m[1], 10)); });
    return "INST-" + String(max + 1).padStart(3, "0");
  }

  /* ---------- rebate + pricing engine ---------- */
  function stcPeriod(dateStr) {
    var d = dateStr ? new Date(dateStr + "T00:00:00") : new Date();
    if (isNaN(d)) d = new Date();
    if (d < new Date("2027-01-01T00:00:00")) return "2026";
    if (d < new Date("2027-04-01T00:00:00")) return "2027Q1";
    return "2027Q2";
  }
  function solarStcs(S, kw, period) {
    if (!kw) return 0;
    var row = S.solarStc[String(kw)] || S.solarStc[kw.toFixed ? kw.toFixed(1) : kw];
    if (!row) return 0;
    return period === "2026" ? row.y2026 : row.y2027;
  }
  function batteryFactor(S, period) {
    if (period === "2026") return S.batteryStc.before2027;
    if (period === "2027Q1") return S.batteryStc.from20270101;
    return S.batteryStc.from20270401;
  }
  /* Battery STC taper: 100% on first 14 kWh, 60% on 14–28 kWh, 15% on 28–50 kWh (2026 rules). */
  function batteryStcs(S, kwh, period) {
    if (!kwh) return 0;
    var f = batteryFactor(S, period);
    var a = Math.min(kwh, 14), b = Math.max(0, Math.min(kwh, 28) - 14), c = Math.max(0, Math.min(kwh, 50) - 28);
    return Math.floor(a * f + b * f * 0.6 + c * f * 0.15);
  }
  function recommendPackage(q) {
    var bill = num(q.bill, 0);
    switch (q.goal) {
      case "solar": return bill > 0 && bill < 380 ? "solar66" : (bill >= 850 ? "solar132" : "solar10");
      case "solarbattery": return bill > 0 && bill < 380 ? "sb66" : (bill >= 850 ? "sb132" : "sb10");
      case "batteryaddon": return bill >= 700 ? "addon135" : "addon10";
      case "offgrid": return "offgrid";
      case "ev": return q.phase === "three" ? "ev22" : "ev7";
      default: return "solar10";
    }
  }

  function calcQuote(q, S, opts) {
    S = S || getSettings();
    opts = opts || {};
    var isEv = q.goal === "ev";
    var pkgKey = q.packageOverride && S.packages[q.packageOverride] ? q.packageOverride : recommendPackage(q);
    var pkg = S.packages[pkgKey];
    var period = opts.period || stcPeriod(q.installDate);
    var surcharges = [], addons = [], notes = [];

    if (!isEv) {
      var r = S.roof[q.roof]; if (r && r.price) surcharges.push({ key: "roof", label: "Roof: " + r.label, amount: r.price });
      var st = S.storeys[q.storeys]; if (st && st.price) surcharges.push({ key: "storeys", label: st.label, amount: st.price });
      var p = S.pitch[q.pitch]; if (p && p.price) surcharges.push({ key: "pitch", label: "Roof pitch " + p.label, amount: p.price });
      var sp = S.splits[q.splits]; if (sp && sp.price) surcharges.push({ key: "splits", label: sp.label, amount: sp.price });
    }
    var sb = S.switchboard[q.switchboard];
    if (sb && sb.price) surcharges.push({ key: "switchboard", label: "Switchboard: " + sb.label, amount: sb.price });

    var selected = Array.isArray(q.addons) ? q.addons : [];
    selected.forEach(function (k) {
      var a = S.addons[k]; if (!a) return;
      if (isEv && k === "evcharger") return;
      if (k === "switchboard" && (q.switchboard === "older" || q.switchboard === "asbestos")) {
        notes.push("Full Switchboard Upgrade add-on not charged again — " + (q.switchboard === "asbestos" ? "asbestos panel replacement" : "switchboard upgrade") + " already included from the site pre-qualifier.");
        return;
      }
      if (k === "asbestos" && q.switchboard === "asbestos") {
        notes.push("Asbestos Meter Panel Removal add-on not charged again — already included from the site pre-qualifier.");
        return;
      }
      if (k === "asbestos" && q.switchboard === "older") {
        notes.push("Asbestos panel removal replaces the switchboard upgrade charge from the site pre-qualifier (no double charge).");
      }
      addons.push({ key: k, label: a.label, amount: a.price });
    });
    if (selected.indexOf("asbestos") >= 0 && q.switchboard === "older") {
      surcharges = surcharges.filter(function (s) { return s.key !== "switchboard"; });
    }

    var surchargeTotal = surcharges.reduce(function (t, s) { return t + num(s.amount); }, 0);
    var addonTotal = addons.reduce(function (t, s) { return t + num(s.amount); }, 0);
    var gross = num(pkg.price) + surchargeTotal + addonTotal;

    var pvStc = isEv || q.goal === "batteryaddon" ? 0 : solarStcs(S, pkg.kw, period);
    var bStc = isEv ? 0 : batteryStcs(S, pkg.batteryKwh, period);
    var pvRebate = pvStc * S.stcPrice;
    var bRebate = bStc * S.stcPrice;
    var net = Math.max(0, gross - pvRebate - bRebate);

    var tier = 1;
    if (!isEv) {
      if (q.goal === "offgrid" || q.roof === "slate" || q.pitch === "steep" || q.splits === "four" || q.switchboard === "asbestos" || selected.indexOf("asbestos") >= 0) tier = 3;
      else if (surchargeTotal > 0 || (q.roof && q.roof !== "colorbond")) tier = 2;
    } else {
      if (q.switchboard === "asbestos") tier = 3; else if (q.switchboard === "older") tier = 2;
    }

    var solarVicPossible = !isEv && q.goal !== "batteryaddon";
    return {
      pkgKey: pkgKey, pkg: pkg, period: period, isEv: isEv,
      surcharges: surcharges, addons: addons, dedupeNotes: notes,
      surchargeTotal: surchargeTotal, addonTotal: addonTotal,
      packagePrice: num(pkg.price), gross: gross,
      pvStc: pvStc, batteryStc: bStc, pvRebate: pvRebate, batteryRebate: bRebate,
      net: net, tier: tier, tierLabel: D.TIERS[tier],
      solarVicPossible: solarVicPossible,
      netWithSolarVic: solarVicPossible ? Math.max(0, net - S.solarVicRebate) : net,
      deposit: Math.round(net * (S.depositPercent || 10) / 100)
    };
  }

  function periodLabel(p) {
    return p === "2026" ? "2026 rates (install by 31 Dec 2026)" : (p === "2027Q1" ? "2027 rates (install 1 Jan – 31 Mar 2027)" : "rates from 1 Apr 2027");
  }

  function quoteSummaryText(q, c, S) {
    var L = [];
    L.push("TrueGrid Solar & Storage — Indicative Quote " + q.ref);
    L.push("ABN " + S.business.abn);
    L.push("");
    L.push("Customer: " + (q.name || ""));
    L.push("Location: " + (q.suburb || "") + " " + (q.postcode || ""));
    L.push("Goal: " + (D.GOALS[q.goal] || q.goal));
    L.push(c.tierLabel);
    L.push("Recommended system: " + c.pkg.label);
    L.push("");
    L.push("Package price: " + money(c.packagePrice));
    c.surcharges.forEach(function (s) { L.push("Surcharge — " + s.label + ": +" + money(s.amount)); });
    c.addons.forEach(function (s) { L.push("Add-on — " + s.label + ": +" + money(s.amount)); });
    L.push("Gross price (inc GST): " + money(c.gross));
    if (c.pvStc) L.push("Indicative solar STC discount (" + c.pvStc + " STCs @ $" + S.stcPrice + "): -" + money(c.pvRebate));
    if (c.batteryStc) L.push("Indicative battery STC discount (" + c.batteryStc + " STCs @ $" + S.stcPrice + "): -" + money(c.batteryRebate));
    L.push("Net indicative out-of-pocket: " + money(c.net));
    if (c.solarVicPossible) L.push("If eligible for the Solar Victoria $1,400 rebate: " + money(c.netWithSolarVic));
    c.dedupeNotes.forEach(function (n) { L.push("Note: " + n); });
    L.push("");
    L.push("Rebate basis: " + periodLabel(c.period) + ". All prices and rebates are indicative, subject to photo/site verification and installation-date eligibility.");
    L.push("TrueGrid Solar & Storage provides quoting, system matching and project coordination. All physical electrical, solar, battery and EV charger installations, grid connections and Certificates of Electrical Safety (COES) are completed by independent licensed Victorian REC & SAA-accredited electricians.");
    return L.join("\n");
  }

  /* ---------- header nav ---------- */
  function initNav() {
    var btn = $(".nav-toggle"), nav = $("#site-nav");
    if (btn && nav) btn.addEventListener("click", function () {
      var open = nav.classList.toggle("open"); btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
  }

  /* ================= QUOTE BUILDER (index.html) ================= */
  function initBuilder() {
    var form = $("#quote-form"); if (!form) return;
    var S = getSettings();
    var state = { step: 1, photos: {}, result: null };

    function val(name) { var el = form.querySelector("[name=" + name + "]:checked") || form.querySelector("[name=" + name + "]:not([type=radio])"); return el ? el.value : ""; }
    function setRadio(name, v) { var el = form.querySelector("[name=" + name + "][value=\"" + v + "\"]"); if (el) { el.checked = true; return true; } return false; }

    /* prefill from URL */
    var params = new URLSearchParams(location.search);
    var goalMap = { solar: "solar", "solar-only": "solar", solarbattery: "solarbattery", "solar-battery": "solarbattery", battery: "solarbattery", batteryaddon: "batteryaddon", "battery-addon": "batteryaddon", offgrid: "offgrid", "off-grid": "offgrid", ev: "ev", "ev-charger": "ev" };
    var g = (params.get("goal") || "").toLowerCase();
    if (goalMap[g]) setRadio("goal", goalMap[g]);
    ["postcode", "suburb", "bill"].forEach(function (k) { if (params.get(k)) { var el = form.querySelector("[name=" + k + "]"); if (el) el.value = params.get(k); } });
    var roofMap = { colorbond: "colorbond", tin: "colorbond", metal: "colorbond", concrete: "concrete", tile: "concrete", terracotta: "terracotta", slate: "slate", kliplok: "kliplok", "klip-lok": "kliplok", flat: "flat" };
    var rf = (params.get("roof") || "").toLowerCase();
    if (roofMap[rf]) setRadio("roof", roofMap[rf]);
    if (params.get("phase") === "three") setRadio("phase", "three");
    if (location.hash === "#quote" || params.toString()) { /* keep */ }

    function isEv() { return val("goal") === "ev"; }

    function applyEvMode() {
      var ev = isEv();
      $$(".roof-only", form).forEach(function (el) { el.hidden = ev; });
      var evNote = $("#ev-skip-note"); if (evNote) evNote.hidden = !ev;
      var evAddon = $("#addon-evcharger-wrap"); if (evAddon) evAddon.hidden = ev;
      if (ev) { var cb = form.querySelector("[name=addon][value=evcharger]"); if (cb) cb.checked = false; }
    }

    /* live price labels from settings */
    function labelPrices() {
      $$("[data-price]", form).forEach(function (el) {
        var path = el.getAttribute("data-price").split("."), o = S;
        path.forEach(function (p) { o = o ? o[p] : undefined; });
        var v = num(o);
        el.textContent = v ? "+$" + v.toLocaleString("en-AU") : "$0";
      });
      $$("[data-pkg]", form).forEach(function (el) { var p = S.packages[el.getAttribute("data-pkg")]; if (p) el.textContent = money(p.price); });
    }
    labelPrices();

    function collect() {
      var addons = $$("[name=addon]:checked", form).map(function (c) { return c.value; });
      return {
        goal: val("goal") || "solar",
        postcode: ($("#postcode") || {}).value || "",
        suburb: ($("#suburb") || {}).value || "",
        bill: num(($("#bill") || {}).value, 0),
        phase: val("phase") || "single",
        roof: val("roof") || "colorbond",
        storeys: val("storeys") || "single",
        pitch: val("pitch") || "low",
        splits: val("splits") || "few",
        switchboard: val("switchboard") || "modern",
        siteNotes: ($("#siteNotes") || {}).value || "",
        addons: addons,
        name: ($("#name") || {}).value || "",
        email: ($("#email") || {}).value || "",
        phone: ($("#phone") || {}).value || "",
        contactTime: ($("#contactTime") || {}).value || "",
        consent: !!($("#consent") && $("#consent").checked)
      };
    }

    function updateSummary() {
      var box = $("#live-summary"); if (!box) return;
      var q = collect(); var c = calcQuote(q, S);
      var html = "<dl>";
      html += "<dt>Goal</dt><dd>" + esc(D.GOALS[q.goal]) + "</dd>";
      html += "<dt>System</dt><dd>" + esc(c.pkg.label) + "</dd>";
      html += "<dt>Package</dt><dd>" + money(c.packagePrice) + "</dd>";
      if (c.surchargeTotal) html += "<dt>Site surcharges</dt><dd>+" + money(c.surchargeTotal) + "</dd>";
      if (c.addonTotal) html += "<dt>Add-ons</dt><dd>+" + money(c.addonTotal) + "</dd>";
      html += "<dt>Gross</dt><dd>" + money(c.gross) + "</dd>";
      if (c.pvRebate) html += "<dt>Solar STCs</dt><dd>-" + money(c.pvRebate) + "</dd>";
      if (c.batteryRebate) html += "<dt>Battery STCs</dt><dd>-" + money(c.batteryRebate) + "</dd>";
      html += "<dt>Indicative net</dt><dd style=\"color:#047857\">" + money(c.net) + "</dd>";
      html += "</dl><p class=\"small muted\" style=\"margin:.8rem 0 0\">" + esc(c.tierLabel) + ". Indicative only — subject to photo/site verification.</p>";
      box.innerHTML = html;
    }

    function showError(id, msg) {
      var el = $("#" + id); if (!el) return;
      el.classList.toggle("invalid", !!msg);
      var e = $("#" + id + "-error"); if (e) e.textContent = msg || "";
    }
    function validateStep(step) {
      var ok = true;
      if (step === 1) {
        var pc = ($("#postcode").value || "").trim();
        if (!/^\d{4}$/.test(pc)) { showError("postcode", "Enter a 4-digit postcode."); ok = false; } else showError("postcode", "");
        if (!($("#suburb").value || "").trim()) { showError("suburb", "Enter your suburb or address."); ok = false; } else showError("suburb", "");
      }
      if (step === 4) {
        if (!($("#name").value || "").trim()) { showError("name", "Enter your name."); ok = false; } else showError("name", "");
        var em = ($("#email").value || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { showError("email", "Enter a valid email address."); ok = false; } else showError("email", "");
        var ph = ($("#phone").value || "").replace(/\s/g, "");
        if (!/^(\+?61|0)\d{8,9}$/.test(ph)) { showError("phone", "Enter a valid Australian phone number."); ok = false; } else showError("phone", "");
        if (!$("#consent").checked) { $("#consent-error").textContent = "Please agree to the Privacy Policy and Terms to continue."; ok = false; } else $("#consent-error").textContent = "";
      }
      return ok;
    }

    function goStep(n) {
      state.step = n;
      $$(".step-panel", form).forEach(function (p) { p.hidden = parseInt(p.getAttribute("data-step"), 10) !== n; });
      $$(".steps li").forEach(function (li) {
        var s = parseInt(li.getAttribute("data-step"), 10);
        li.classList.toggle("active", s === n); li.classList.toggle("done", s < n);
      });
      if (n === 2) applyEvMode();
      var top = $("#quote"); if (top) top.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    $$("[data-next]", form).forEach(function (b) {
      b.addEventListener("click", function () {
        if (!validateStep(state.step)) return;
        var n = state.step + 1;
        if (state.step === 1 && isEv()) n = 2; /* step 2 shows switchboard only */
        goStep(Math.min(4, n));
      });
    });
    $$("[data-prev]", form).forEach(function (b) { b.addEventListener("click", function () { goStep(Math.max(1, state.step - 1)); }); });
    form.addEventListener("input", function () { applyEvMode(); updateSummary(); });
    form.addEventListener("change", function () { applyEvMode(); updateSummary(); });

    /* photos */
    function compress(file, cb) {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 1000, w = img.width, h = img.height;
          if (w > max || h > max) { var s = max / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
          var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
          cv.getContext("2d").drawImage(img, 0, 0, w, h);
          cb(cv.toDataURL("image/jpeg", 0.62));
        };
        img.onerror = function () { cb(null); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }
    $$("input[data-photo]", form).forEach(function (inp) {
      inp.addEventListener("change", function () {
        var key = inp.getAttribute("data-photo"), f = inp.files && inp.files[0];
        var prev = $("#preview-" + key);
        if (!f) { delete state.photos[key]; if (prev) prev.hidden = true; return; }
        if (!/^image\//.test(f.type)) { toast("Please choose an image file"); inp.value = ""; return; }
        compress(f, function (url) {
          if (!url) { toast("Could not read that image"); return; }
          state.photos[key] = url;
          if (prev) { prev.src = url; prev.hidden = false; }
        });
      });
    });

    function renderResult(q, c) {
      var box = $("#quote-result");
      var tierClass = c.tier === 1 ? "" : (c.tier === 2 ? " t2" : " t3");
      var h = '<div class="result" id="result-card"><div class="result-head"><div><p class="eyebrow" style="margin:0">Your indicative quote</p><h2>Reference ' + esc(q.ref) + '</h2></div><span class="badge' + tierClass + '">' + esc(c.tierLabel) + '</span></div><div class="result-body">';
      h += '<p><strong>Recommended system:</strong> ' + esc(c.pkg.label) + '<br><span class="muted small">' + esc(D.GOALS[q.goal]) + ' · ' + esc(q.suburb) + ' ' + esc(q.postcode) + ' · ' + (q.phase === "three" ? "Three-phase" : "Single-phase") + '</span></p>';
      h += '<table class="lines"><tbody>';
      h += '<tr><td>Package price (inc GST)</td><td class="amt">' + money(c.packagePrice) + '</td></tr>';
      if (c.surcharges.length) {
        h += '<tr class="group"><td colspan="2">Itemised site surcharges</td></tr>';
        c.surcharges.forEach(function (s) { h += '<tr class="sub"><td>' + esc(s.label) + '</td><td class="amt">+' + money(s.amount) + '</td></tr>'; });
      }
      if (c.addons.length) {
        h += '<tr class="group"><td colspan="2">Itemised add-ons</td></tr>';
        c.addons.forEach(function (s) { h += '<tr class="sub"><td>' + esc(s.label) + '</td><td class="amt">+' + money(s.amount) + '</td></tr>'; });
      }
      h += '<tr><td><strong>Gross price (inc GST)</strong></td><td class="amt"><strong>' + money(c.gross) + '</strong></td></tr>';
      if (c.pvStc) h += '<tr class="rebate"><td>Indicative Melbourne Zone 4 solar STC discount (' + c.pvStc + ' STCs × $' + S.stcPrice + ')</td><td class="amt">-' + money(c.pvRebate) + '</td></tr>';
      if (c.batteryStc) h += '<tr class="rebate"><td>Indicative Cheaper Home Batteries discount (' + c.batteryStc + ' STCs × $' + S.stcPrice + ')</td><td class="amt">-' + money(c.batteryRebate) + '</td></tr>';
      if (c.isEv) h += '<tr class="sub"><td>EV charger only — no solar STCs apply</td><td class="amt">$0</td></tr>';
      h += '<tr class="total"><td>Net indicative out-of-pocket (AUD)</td><td class="amt">' + money(c.net) + '</td></tr>';
      h += '</tbody></table>';
      if (c.solarVicPossible) h += '<div class="notice green" style="margin-top:1rem"><strong>Solar Victoria $1,400 rebate:</strong> eligible owner-occupiers may receive up to $1,400 (plus an optional $1,400 interest-free loan), subject to Solar Victoria criteria and an authorised retailer. If eligible, your indicative net would be <strong>' + money(c.netWithSolarVic) + '</strong>. Not deducted above.</div>';
      h += '<p class="small muted" style="margin-top:.8rem">Rebate basis: ' + esc(periodLabel(c.period)) + '. All prices and rebates are indicative and subject to photo/site verification and installation-date eligibility. STC values assume $' + S.stcPrice + ' per STC.</p>';
      c.dedupeNotes.forEach(function (n) { h += '<p class="notice info small">' + esc(n) + '</p>'; });
      if (c.tier === 3) h += '<p class="notice small"><strong>Site check required:</strong> complex or off-grid sites are confirmed only after photo review or a site assessment, and pricing may change.</p>';
      h += '<div class="notice info small" style="margin-top:.8rem"><strong>Licensed electrical sign-off:</strong> TrueGrid Solar &amp; Storage provides quoting, system matching and project coordination. All physical electrical, solar, battery and EV charger installations, grid connections and Certificates of Electrical Safety (COES) are completed by independent licensed Victorian REC &amp; SAA-accredited electricians.</div>';
      h += '<div class="btn-row"><button type="button" class="btn btn-dark" id="copy-quote">Copy Quote Summary</button><a class="btn btn-primary" id="email-quote" href="#">Email Quote to TrueGrid</a><button type="button" class="btn btn-outline" id="new-quote">Start Another Quote</button></div>';
      h += '<p class="small muted" id="saved-note" style="margin-top:.8rem"></p>';
      h += '</div></div>';
      box.innerHTML = h; box.hidden = false;

      var text = quoteSummaryText(q, c, S);
      $("#copy-quote").addEventListener("click", function () { copyText(text, "Quote summary copied"); });
      var to = S.eft.contactEmail ? encodeURIComponent(S.eft.contactEmail) : "";
      $("#email-quote").href = "mailto:" + to + "?subject=" + encodeURIComponent("TrueGrid Quote " + q.ref + " — " + (q.suburb || "")) + "&body=" + encodeURIComponent(text + "\n\nPhotos: please attach roof, switchboard and power bill photos if available.");
      $("#new-quote").addEventListener("click", function () {
        form.reset(); state.photos = {}; $$("img[id^=preview-]", form).forEach(function (i) { i.hidden = true; });
        box.hidden = true; form.hidden = false; $("#builder-layout").hidden = false; applyEvMode(); updateSummary(); goStep(1);
      });
      box.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!validateStep(4)) return;
      S = getSettings();
      var q = collect();
      var quotes = getQuotes();
      q.ref = nextQuoteRef(quotes);
      q.createdAt = new Date().toISOString();
      q.photos = clone(state.photos);
      q.status = "New"; q.paymentStatus = "Unpaid"; q.assignedInstaller = ""; q.adminNotes = "";
      var c = calcQuote(q, S);
      q.snapshot = { net: c.net, gross: c.gross, tier: c.tier, system: c.pkg.label };
      quotes.push(q);
      var saved = saveQuotes(quotes);
      if (!saved && q.photos && Object.keys(q.photos).length) { q.photos = {}; saved = saveQuotes(quotes); }
      $("#builder-layout").hidden = true;
      renderResult(q, c);
      var sn = $("#saved-note");
      if (sn) sn.textContent = saved ? "Saved to this browser's quote list (reference " + q.ref + "). Use “Email Quote to TrueGrid” to send it to us." : "Your browser could not store this quote — please use “Email Quote to TrueGrid” to send it to us.";
    });

    applyEvMode(); updateSummary(); goStep(1);
    if (params.toString() && $("#quote")) setTimeout(function () { $("#quote").scrollIntoView({ block: "start" }); }, 50);
  }

  /* ================= CALCULATOR ================= */
  function initCalculator() {
    var root = $("#calculator"); if (!root) return;
    var S = getSettings();
    var bill = $("#calc-bill"), pc = $("#calc-postcode"), goal = $("#calc-goal"), roof = $("#calc-roof"), phase = $("#calc-phase");
    var ASSUME = { tariff: 0.30, feedIn: 0.04, yieldPerKw: 3.6 };

    function savings(c, qbill) {
      var annualBill = qbill * 4;
      if (c.isEv) return { annual: 0, note: "EV charger savings depend on your EV tariff and driving — not estimated here." };
      var gen = c.pkg.kw * ASSUME.yieldPerKw * 365;
      var selfUse = c.pkg.batteryKwh ? 0.75 : 0.4;
      if (q.goal === "batteryaddon") {
        var extra = Math.min(c.pkg.batteryKwh * 0.8 * 365, annualBill / ASSUME.tariff);
        return { annual: Math.round(extra * (ASSUME.tariff - ASSUME.feedIn)) };
      }
      var usage = annualBill / ASSUME.tariff;
      var used = Math.min(gen * selfUse, usage * 0.95);
      var exported = Math.max(0, gen - used);
      return { annual: Math.round(used * ASSUME.tariff + exported * ASSUME.feedIn) };
    }
    var q = {};
    function run() {
      q = { goal: goal.value, bill: num(bill.value), postcode: pc.value, roof: roof.value, phase: phase ? phase.value : "single", storeys: "single", pitch: "low", splits: "few", switchboard: "modern", addons: [] };
      $("#calc-bill-val").textContent = money(q.bill);
      var c26 = calcQuote(q, S, { period: "2026" });
      var c27 = calcQuote(q, S, { period: "2027Q1" });
      var sv = savings(c26, q.bill);
      var out = $("#calc-results");
      var h = '<p class="eyebrow" style="margin-bottom:.2rem">Recommended system</p><h3 style="margin-top:0">' + esc(c26.pkg.label) + '</h3>';
      h += '<div class="grid cols-2" style="margin-bottom:1rem">';
      h += '<div class="stat"><span>Indicative annual bill savings</span><b>' + (c26.isEv ? "—" : money(sv.annual)) + '</b></div>';
      h += '<div class="stat"><span>Estimated payback (2026 net)</span><b>' + (sv.annual > 0 ? (c26.net / sv.annual).toFixed(1) + " yrs" : "—") + '</b></div></div>';
      if (sv.note) h += '<p class="small muted">' + esc(sv.note) + '</p>';
      h += '<div class="table-scroll"><table class="data"><thead><tr><th>Item</th><th>Install by 31 Dec 2026</th><th>Install from 1 Jan 2027</th></tr></thead><tbody>';
      h += '<tr><td>Gross price incl. roof surcharge</td><td>' + money(c26.gross) + '</td><td>' + money(c27.gross) + '</td></tr>';
      h += '<tr><td>Solar STCs</td><td>' + c26.pvStc + ' (' + money(c26.pvRebate) + ')</td><td>' + c27.pvStc + ' (' + money(c27.pvRebate) + ')</td></tr>';
      h += '<tr><td>Battery STCs</td><td>' + c26.batteryStc + ' (' + money(c26.batteryRebate) + ')</td><td>' + c27.batteryStc + ' (' + money(c27.batteryRebate) + ')</td></tr>';
      h += '<tr><td><strong>Net indicative price</strong></td><td><strong>' + money(c26.net) + '</strong></td><td><strong>' + money(c27.net) + '</strong></td></tr>';
      if (c26.solarVicPossible) h += '<tr><td>If eligible for Solar Victoria $1,400</td><td>' + money(c26.netWithSolarVic) + '</td><td>' + money(c27.netWithSolarVic) + '</td></tr>';
      h += '</tbody></table></div>';
      var diff = c27.net - c26.net;
      if (diff > 0) h += '<p class="notice small" style="margin-top:1rem">Installing in 2027 instead of 2026 reduces the indicative rebate by about <strong>' + money(diff) + '</strong> for this system.</p>';
      h += '<p class="small muted">Savings assume ~$' + ASSUME.tariff.toFixed(2) + '/kWh usage tariff, ~$' + ASSUME.feedIn.toFixed(2) + '/kWh feed-in and ~' + ASSUME.yieldPerKw + ' kWh per kW per day in Melbourne. Indicative only, subject to photo/site verification and installation-date eligibility.</p>';
      var href = "index.html?goal=" + encodeURIComponent(q.goal) + "&postcode=" + encodeURIComponent(q.postcode || "") + "&bill=" + encodeURIComponent(q.bill) + "&roof=" + encodeURIComponent(q.roof) + (q.phase === "three" ? "&phase=three" : "") + "#quote";
      h += '<div class="btn-row"><a class="btn btn-primary" id="lock-quote" href="' + esc(href) + '">Lock In This Quote →</a></div>';
      out.innerHTML = h;
    }
    [bill, pc, goal, roof, phase].forEach(function (el) { if (el) { el.addEventListener("input", run); el.addEventListener("change", run); } });
    run();
  }

  /* ================= INSTALLER APPLICATION ================= */
  function initInstallerForm() {
    var form = $("#installer-form"); if (!form) return;
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var consent = $("#i-consent");
      if (!consent.checked) { $("#i-consent-error").textContent = "Please confirm consent to continue."; return; }
      $("#i-consent-error").textContent = "";
      if (!form.checkValidity()) { form.reportValidity(); return; }
      var list = getInstallers();
      var f = function (id) { var el = $("#" + id); return el ? el.value.trim() : ""; };
      var app = {
        ref: nextInstallerRef(list), createdAt: new Date().toISOString(),
        company: f("i-company"), abn: f("i-abn"), contactName: f("i-contact"), email: f("i-email"), phone: f("i-phone"),
        rec: f("i-rec"), saa: f("i-saa"), netcc: f("i-netcc"), solarVic: f("i-solarvic"), pliExpiry: f("i-pli"),
        regions: f("i-regions"), capabilities: f("i-capabilities"), preference: f("i-preference"),
        status: "Pending Review", notes: "", application: true
      };
      list.push(app); saveInstallers(list);
      var L = ["TrueGrid Solar & Storage — Installer Partner Application " + app.ref, "",
        "Company: " + app.company, "ABN: " + app.abn, "Contact: " + app.contactName, "Email: " + app.email, "Phone: " + app.phone,
        "VIC REC: " + app.rec, "SAA accreditation: " + app.saa, "NETCC Approved Seller: " + app.netcc, "Solar Victoria Approved Retailer: " + app.solarVic,
        "$20M Public Liability expiry: " + app.pliExpiry, "Service regions: " + app.regions, "Capabilities / brands: " + app.capabilities,
        "Partnership preference: " + app.preference];
      var text = L.join("\n");
      var box = $("#installer-result");
      box.innerHTML = '<div class="notice green"><strong>Application received — reference ' + esc(app.ref) + '.</strong> Saved in this browser. Copy the summary below and email it to TrueGrid so we can review your details.</div>' +
        '<textarea class="email-box" id="installer-summary" readonly style="margin-top:1rem">' + esc(text) + '</textarea>' +
        '<div class="btn-row"><button type="button" class="btn btn-dark" id="copy-inst">Copy Application Summary</button></div>';
      box.hidden = false;
      $("#copy-inst").addEventListener("click", function () { copyText(text, "Application summary copied"); });
      form.hidden = true;
      box.scrollIntoView({ behavior: "smooth" });
    });
  }

  /* ================= ADMIN ================= */
  function initAdmin() {
    var root = $("#admin"); if (!root) return;
    var S = getSettings();

    $$(".tabs button").forEach(function (b) {
      b.addEventListener("click", function () {
        $$(".tabs button").forEach(function (x) { x.setAttribute("aria-selected", x === b ? "true" : "false"); });
        $$(".tab-panel").forEach(function (p) { p.hidden = p.id !== b.getAttribute("data-tab"); });
        if (b.getAttribute("data-tab") === "tab-quotes") renderQueue();
        if (b.getAttribute("data-tab") === "tab-installers") renderInstallers();
      });
    });

    /* ----- quotes ----- */
    var selectedRef = null;
    function statusBadge(s) {
      var cls = s === "Completed" ? "" : (s === "New" ? " blue" : " grey");
      return '<span class="badge' + cls + '">' + esc(s) + '</span>';
    }
    function renderStats() {
      var qs = getQuotes(), ins = getInstallers();
      $("#stat-quotes").textContent = qs.length;
      $("#stat-new").textContent = qs.filter(function (q) { return q.status === "New"; }).length;
      $("#stat-passed").textContent = qs.filter(function (q) { return q.status === "Passed to Installer"; }).length;
      $("#stat-approved").textContent = ins.filter(function (i) { return i.status === "Approved"; }).length;
    }
    function renderQueue() {
      S = getSettings(); renderStats();
      var qs = getQuotes().slice().sort(function (a, b) { return (b.createdAt || "").localeCompare(a.createdAt || ""); });
      var filter = ($("#queue-filter") || {}).value || "";
      var list = $("#queue-list");
      var html = "";
      qs.filter(function (q) { return !filter || q.status === filter; }).forEach(function (q) {
        var c = calcQuote(q, S);
        html += '<button type="button" class="queue-item' + (q.ref === selectedRef ? " active" : "") + '" data-ref="' + esc(q.ref) + '"><div class="top"><strong>' + esc(q.ref) + ' · ' + esc(q.suburb || "") + ' ' + esc(q.postcode || "") + '</strong>' + statusBadge(q.status || "New") + '</div>' +
          '<div class="small muted">' + esc(q.name || "") + ' · ' + esc(c.pkg.label) + ' · Net ' + money(c.net) + ' · ' + esc(q.paymentStatus || "Unpaid") + (q.seeded ? " · sample" : "") + '</div></button>';
      });
      list.innerHTML = html || '<p class="muted">No quotes match this filter.</p>';
      $$(".queue-item", list).forEach(function (b) { b.addEventListener("click", function () { selectedRef = b.getAttribute("data-ref"); renderQueue(); renderDetail(); }); });
      if (selectedRef) renderDetail();
    }

    function opt(list, sel) { return list.map(function (v) { return '<option value="' + esc(v) + '"' + (v === sel ? " selected" : "") + '>' + esc(v) + '</option>'; }).join(""); }
    function mapOpts(map, sel) { return Object.keys(map).map(function (k) { return '<option value="' + esc(k) + '"' + (k === sel ? " selected" : "") + '>' + esc(map[k].label || map[k]) + '</option>'; }).join(""); }

    function renderDetail() {
      var pane = $("#quote-detail");
      var quotes = getQuotes();
      var q = quotes.filter(function (x) { return x.ref === selectedRef; })[0];
      if (!q) { pane.innerHTML = '<div class="card"><p class="muted">Select a job from the queue to inspect it.</p></div>'; return; }
      var c = calcQuote(q, S);
      var installers = getInstallers();
      var approved = installers.filter(function (i) { return i.status === "Approved"; });
      var h = '<div class="card"><div class="top" style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap"><h2 style="margin:0">' + esc(q.ref) + ' — ' + esc(q.name || "") + '</h2><span class="badge' + (c.tier === 2 ? " t2" : c.tier === 3 ? " t3" : "") + '">' + esc(c.tierLabel) + '</span></div>';
      h += '<p class="small muted">Received ' + esc(fmtDate(q.createdAt)) + (q.seeded ? " · seeded sample job" : "") + '</p>';
      h += '<div class="field-row two"><div class="field"><label for="d-status">Job status</label><select id="d-status">' + opt(D.JOB_STATUSES, q.status || "New") + '</select></div>';
      h += '<div class="field"><label for="d-pay">EFT payment status</label><select id="d-pay">' + opt(D.PAY_STATUSES, q.paymentStatus || "Unpaid") + '</select></div></div>';
      h += '<div class="field"><label for="d-installer">Assigned installer (approved roster)</label><select id="d-installer"><option value="">— Unassigned —</option>' + approved.map(function (i) { return '<option value="' + esc(i.ref) + '"' + (q.assignedInstaller === i.ref ? " selected" : "") + '>' + esc(i.company) + ' (' + esc(i.ref) + ')</option>'; }).join("") + '</select>';
      if (q.assignedInstaller && !approved.some(function (i) { return i.ref === q.assignedInstaller; })) h += '<p class="error">Previously assigned installer is no longer approved.</p>';
      h += '</div>';

      h += '<h3>System &amp; site</h3><div class="field-row two">';
      h += '<div class="field"><label for="d-goal">Goal</label><select id="d-goal">' + mapOpts(D.GOALS, q.goal) + '</select></div>';
      h += '<div class="field"><label for="d-pkg">System / package</label><select id="d-pkg"><option value="">Auto: ' + esc(calcQuote(Object.assign({}, q, { packageOverride: "" }), S).pkg.label) + '</option>' + Object.keys(S.packages).map(function (k) { return '<option value="' + k + '"' + (q.packageOverride === k ? " selected" : "") + '>' + esc(S.packages[k].label) + ' — ' + money(S.packages[k].price) + '</option>'; }).join("") + '</select></div>';
      h += '<div class="field"><label for="d-roof">Roof</label><select id="d-roof">' + mapOpts(S.roof, q.roof) + '</select></div>';
      h += '<div class="field"><label for="d-storeys">Storeys</label><select id="d-storeys">' + mapOpts(S.storeys, q.storeys) + '</select></div>';
      h += '<div class="field"><label for="d-pitch">Pitch</label><select id="d-pitch">' + mapOpts(S.pitch, q.pitch) + '</select></div>';
      h += '<div class="field"><label for="d-splits">Array splits</label><select id="d-splits">' + mapOpts(S.splits, q.splits) + '</select></div>';
      h += '<div class="field"><label for="d-switchboard">Switchboard</label><select id="d-switchboard">' + mapOpts(S.switchboard, q.switchboard) + '</select></div>';
      h += '<div class="field"><label for="d-phase">Phase</label><select id="d-phase"><option value="single"' + (q.phase !== "three" ? " selected" : "") + '>Single-phase</option><option value="three"' + (q.phase === "three" ? " selected" : "") + '>Three-phase</option></select></div>';
      h += '<div class="field"><label for="d-install">Planned install date (rebate basis)</label><input type="date" id="d-install" value="' + esc(q.installDate || "") + '"></div>';
      h += '</div>';
      h += '<fieldset class="choices"><legend>Add-ons</legend><div class="grid cols-2">';
      Object.keys(S.addons).forEach(function (k) {
        var on = (q.addons || []).indexOf(k) >= 0;
        h += '<label class="checkline"><input type="checkbox" class="d-addon" value="' + k + '"' + (on ? " checked" : "") + '> <span>' + esc(S.addons[k].label) + ' (' + money(S.addons[k].price) + ')</span></label>';
      });
      h += '</div></fieldset>';
      h += '<div class="field"><label for="d-notes">Admin notes</label><textarea id="d-notes" rows="2">' + esc(q.adminNotes || "") + '</textarea></div>';
      h += '<div class="btn-row"><button type="button" class="btn btn-emerald" id="d-save">Save Changes</button><button type="button" class="btn btn-outline" id="d-delete">Delete Job</button></div>';

      h += '<h3 style="margin-top:1.4rem">Customer</h3><p>' + esc(q.name) + '<br>' + esc(q.email) + ' · ' + esc(q.phone) + '<br>' + esc(siteAddress(q)) + '<br><span class="small muted">Preferred contact: ' + esc(q.contactTime || "Any") + ' · Quarterly bill: ' + money(q.bill) + '</span></p>';
      if (q.siteNotes) h += '<p><strong>Site notes:</strong> ' + esc(q.siteNotes) + '</p>';

      h += '<h3>Photos</h3>';
      var ph = q.photos || {}, keys = Object.keys(ph);
      if (!keys.length) h += '<p class="muted small">No photos uploaded.</p>';
      else { h += '<div class="thumbs">'; keys.forEach(function (k) { h += '<figure><a href="' + esc(ph[k]) + '" target="_blank" rel="noopener"><img src="' + esc(ph[k]) + '" alt="' + esc(k) + ' photo"></a><figcaption>' + esc(k) + '</figcaption></figure>'; }); h += '</div>'; }

      h += '<h3 style="margin-top:1.2rem">Pricing breakdown</h3><table class="lines"><tbody>';
      h += '<tr><td>' + esc(c.pkg.label) + '</td><td class="amt">' + money(c.packagePrice) + '</td></tr>';
      c.surcharges.forEach(function (s) { h += '<tr class="sub"><td>' + esc(s.label) + '</td><td class="amt">+' + money(s.amount) + '</td></tr>'; });
      c.addons.forEach(function (s) { h += '<tr class="sub"><td>' + esc(s.label) + '</td><td class="amt">+' + money(s.amount) + '</td></tr>'; });
      h += '<tr><td><strong>Gross</strong></td><td class="amt"><strong>' + money(c.gross) + '</strong></td></tr>';
      if (c.pvStc) h += '<tr class="rebate"><td>Solar STCs (' + c.pvStc + ')</td><td class="amt">-' + money(c.pvRebate) + '</td></tr>';
      if (c.batteryStc) h += '<tr class="rebate"><td>Battery STCs (' + c.batteryStc + ')</td><td class="amt">-' + money(c.batteryRebate) + '</td></tr>';
      h += '<tr class="total"><td>Net indicative</td><td class="amt">' + money(c.net) + '</td></tr>';
      h += '<tr><td>' + (S.depositPercent || 10) + '% EFT deposit</td><td class="amt">' + money(c.deposit) + '</td></tr></tbody></table>';
      h += '<p class="small muted">Rebate basis: ' + esc(periodLabel(c.period)) + '. Indicative only.</p>';
      c.dedupeNotes.forEach(function (n) { h += '<p class="notice info small">' + esc(n) + '</p>'; });

      h += '<div class="btn-row no-print"><button type="button" class="btn btn-primary" id="d-invoice">Generate 10% EFT Deposit Tax Invoice</button><button type="button" class="btn btn-dark" id="d-handoff">Copy Installer Job Handoff Email</button><button type="button" class="btn btn-outline" id="d-customer">Copy Customer Quote &amp; EFT Deposit Email</button></div>';
      h += '<div id="invoice-area"></div><div id="email-area"></div></div>';
      pane.innerHTML = h;

      function update(mut) {
        var all = getQuotes();
        all.forEach(function (x) { if (x.ref === q.ref) mut(x); });
        saveQuotes(all);
      }
      $("#d-status").addEventListener("change", function (e) { update(function (x) { x.status = e.target.value; }); renderQueue(); toast("Status updated"); });
      $("#d-pay").addEventListener("change", function (e) { update(function (x) { x.paymentStatus = e.target.value; }); renderQueue(); toast("Payment status updated"); });
      $("#d-installer").addEventListener("change", function (e) { update(function (x) { x.assignedInstaller = e.target.value; }); toast("Installer assignment saved"); });
      $("#d-save").addEventListener("click", function () {
        update(function (x) {
          x.goal = $("#d-goal").value; x.packageOverride = $("#d-pkg").value;
          x.roof = $("#d-roof").value; x.storeys = $("#d-storeys").value; x.pitch = $("#d-pitch").value; x.splits = $("#d-splits").value;
          x.switchboard = $("#d-switchboard").value; x.phase = $("#d-phase").value; x.installDate = $("#d-install").value;
          x.addons = $$(".d-addon:checked", pane).map(function (cb) { return cb.value; });
          x.adminNotes = $("#d-notes").value;
        });
        renderQueue(); renderDetail(); toast("Job saved");
      });
      $("#d-delete").addEventListener("click", function () {
        if (!confirm("Delete job " + q.ref + " from this browser?")) return;
        saveQuotes(getQuotes().filter(function (x) { return x.ref !== q.ref; }));
        selectedRef = null; renderQueue(); renderDetail();
      });
      $("#d-invoice").addEventListener("click", function () { renderInvoice(q); });
      $("#d-handoff").addEventListener("click", function () { showEmail("Installer Job Handoff Email — " + q.ref, handoffEmail(q)); });
      $("#d-customer").addEventListener("click", function () { showEmail("Customer Quote & EFT Deposit Email — " + q.ref, customerEmail(q)); });
    }

    function siteAddress(q) {
    var tail = ((q.suburb || "") + " VIC " + (q.postcode || "")).trim();
    var a = (q.address || "").trim();
    if (!a) return tail;
    if (q.suburb && a.toLowerCase().indexOf(String(q.suburb).toLowerCase()) >= 0) return a;
    return a + ", " + tail;
  }
  function assignedInstaller(q) {
      return getInstallers().filter(function (i) { return i.ref === q.assignedInstaller; })[0] || null;
    }
    function eftLines() {
      var e = S.eft;
      return ["Account name: " + (e.accountName || "[Account name — add in Pricing & EFT Settings]"),
        "BSB: " + (e.bsb || "[BSB — add in Pricing & EFT Settings]"),
        "Account number: " + (e.accountNumber || "[Account number — add in Pricing & EFT Settings]")];
    }
    function siteLines(q) {
      var L = [];
      L.push("Goal: " + (D.GOALS[q.goal] || q.goal));
      L.push("Supply: " + (q.phase === "three" ? "Three-phase" : "Single-phase"));
      if (q.goal !== "ev") {
        L.push("Roof: " + ((S.roof[q.roof] || {}).label || q.roof));
        L.push("Storeys: " + ((S.storeys[q.storeys] || {}).label || q.storeys));
        L.push("Pitch: " + ((S.pitch[q.pitch] || {}).label || q.pitch));
        L.push("Array splits: " + ((S.splits[q.splits] || {}).label || q.splits));
      }
      L.push("Switchboard: " + ((S.switchboard[q.switchboard] || {}).label || q.switchboard));
      if (q.siteNotes) L.push("Site notes: " + q.siteNotes);
      return L;
    }
    function handoffEmail(q) {
      var c = calcQuote(q, S), ins = assignedInstaller(q);
      var L = [];
      L.push("Subject: Job handoff " + q.ref + " — " + (q.suburb || "") + " " + (q.postcode || "") + " — " + c.pkg.label);
      L.push("");
      L.push("Hi " + (ins ? ins.contactName : "[Installer contact]") + ",");
      L.push("");
      L.push("Please find the job details for TrueGrid Solar & Storage job " + q.ref + ". Please confirm availability, review the site details/photos and advise your install date.");
      L.push("");
      L.push("JOB: " + q.ref + "  |  " + c.tierLabel);
      L.push("System: " + c.pkg.label);
      L.push("Site: " + siteAddress(q));
      L = L.concat(siteLines(q));
      L.push("Add-ons: " + (c.addons.length ? c.addons.map(function (a) { return a.label; }).join(", ") : "None"));
      L.push("Surcharges applied: " + (c.surcharges.length ? c.surcharges.map(function (a) { return a.label; }).join(", ") : "None"));
      L.push("Photos supplied: " + (q.photos && Object.keys(q.photos).length ? Object.keys(q.photos).join(", ") : "None yet"));
      L.push("");
      L.push("CUSTOMER");
      L.push(q.name + " · " + q.phone + " · " + q.email);
      L.push("Preferred contact time: " + (q.contactTime || "Any"));
      L.push("");
      L.push("Please carry out all electrical, solar, battery and EV charger installation work, grid connection and issue the Certificate of Electrical Safety (COES) under your Victorian REC licence and SAA accreditation. Please flag any site conditions that differ from the details above before proceeding.");
      if (q.adminNotes) { L.push(""); L.push("Internal notes: " + q.adminNotes); }
      L.push("");
      L.push("Thanks,");
      L.push("TrueGrid Solar & Storage");
      L.push("ABN " + S.business.abn + (S.eft.contactEmail ? " · " + S.eft.contactEmail : ""));
      return L.join("\n");
    }
    function customerEmail(q) {
      var c = calcQuote(q, S);
      var L = [];
      L.push("Subject: Your TrueGrid Solar & Storage quote " + q.ref + " and deposit details");
      L.push("");
      L.push("Hi " + (q.name || "") + ",");
      L.push("");
      L.push("Thank you for requesting a quote from TrueGrid Solar & Storage. Here is your indicative quote:");
      L.push("");
      L.push(quoteSummaryText(q, c, S));
      L.push("");
      L.push("To secure your installation booking, a " + (S.depositPercent || 10) + "% deposit of " + money(c.deposit) + " is payable by EFT:");
      L = L.concat(eftLines());
      L.push("Reference: INV-" + q.ref);
      L.push("");
      L.push("Once your deposit is received we will confirm your booking and coordinate your installation with an independent licensed Victorian REC & SAA-accredited electrician, who completes the installation, grid connection and Certificate of Electrical Safety.");
      L.push("");
      L.push("Kind regards,");
      L.push("TrueGrid Solar & Storage");
      L.push("ABN " + S.business.abn + " · " + S.business.social);
      return L.join("\n");
    }
    function showEmail(title, text) {
      var area = $("#email-area");
      area.innerHTML = '<div class="card no-print" style="margin-top:1rem"><h3>' + esc(title) + '</h3><textarea class="email-box" id="email-text" readonly></textarea><div class="btn-row"><button type="button" class="btn btn-dark btn-sm" id="email-copy">Copy to Clipboard</button></div></div>';
      $("#email-text").value = text;
      $("#email-copy").addEventListener("click", function () { copyText(text, "Email copied"); });
      copyText(text, "Email copied");
      area.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    function renderInvoice(q) {
      var c = calcQuote(q, S);
      var dep = c.deposit, depEx = dep / 1.1, gst = dep - depEx;
      var today = new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
      var h = '<div class="invoice" id="invoice"><div class="invoice-head"><div><h2>Tax Invoice</h2><p style="margin:0"><strong>INV-' + esc(q.ref) + '</strong><br>Date: ' + esc(today) + '</p></div>' +
        '<div style="text-align:right"><strong>' + esc(S.business.name) + '</strong><br>ABN ' + esc(S.business.abn) + '<br>' + esc(S.business.location) + (S.eft.contactEmail ? '<br>' + esc(S.eft.contactEmail) : "") + '</div></div>';
      h += '<div class="invoice-meta"><div><strong>Bill to</strong><br>' + esc(q.name) + '<br>' + esc(siteAddress(q)) + '<br>' + esc(q.email) + '</div>' +
        '<div><strong>Job</strong><br>Quote reference ' + esc(q.ref) + '<br>' + esc(c.pkg.label) + '</div></div>';
      h += '<table class="lines" style="margin-top:1rem"><tbody><tr class="group"><td>Description</td><td class="amt">Amount (AUD)</td></tr>';
      h += '<tr><td>' + (S.depositPercent || 10) + '% deposit for ' + esc(c.pkg.label) + ' — net indicative job total ' + money(c.net) + ' (inc GST)</td><td class="amt">' + money(dep) + '</td></tr>';
      h += '<tr class="sub"><td>Includes GST</td><td class="amt">$' + gst.toFixed(2) + '</td></tr>';
      h += '<tr class="total"><td>Deposit due (inc GST)</td><td class="amt">$' + dep.toFixed(2) + '</td></tr></tbody></table>';
      h += '<h3 style="margin-top:1.2rem">Payment by EFT</h3><div class="field-row two no-print">';
      h += '<div class="field"><label for="inv-name">Account name</label><input type="text" id="inv-name" value="' + esc(S.eft.accountName) + '" placeholder="Account name"></div>';
      h += '<div class="field"><label for="inv-bsb">BSB</label><input type="text" id="inv-bsb" value="' + esc(S.eft.bsb) + '" placeholder="000-000"></div>';
      h += '<div class="field"><label for="inv-acc">Account number</label><input type="text" id="inv-acc" value="' + esc(S.eft.accountNumber) + '" placeholder="Account number"></div>';
      h += '<div class="field"><label>Reference</label><input type="text" value="INV-' + esc(q.ref) + '" readonly></div></div>';
      h += '<p class="print-only" id="inv-eft-print"></p>';
      h += '<div id="inv-eft-view" class="small"></div>';
      h += '<p class="small muted" style="margin-top:1rem">Deposit amount is based on an indicative quote, subject to photo/site verification and installation-date eligibility. TrueGrid Solar &amp; Storage provides quoting, system matching and project coordination; installation, grid connection and the Certificate of Electrical Safety are completed by an independent licensed Victorian REC &amp; SAA-accredited electrician.</p>';
      h += '<div class="btn-row no-print"><button type="button" class="btn btn-dark btn-sm" id="inv-print">Print / Save PDF</button><button type="button" class="btn btn-outline btn-sm" id="inv-copy">Copy Invoice Text</button><button type="button" class="btn btn-emerald btn-sm" id="inv-save-eft">Save EFT Details to Settings</button></div></div>';
      $("#invoice-area").innerHTML = h;
      function eftView() {
        var n = $("#inv-name").value, b = $("#inv-bsb").value, a = $("#inv-acc").value;
        var t = "Account name: " + (n || "____________") + "\nBSB: " + (b || "____________") + "\nAccount number: " + (a || "____________") + "\nReference: INV-" + q.ref;
        $("#inv-eft-print").textContent = t;
        return t;
      }
      ["inv-name", "inv-bsb", "inv-acc"].forEach(function (id) { $("#" + id).addEventListener("input", eftView); });
      eftView();
      $("#inv-print").addEventListener("click", function () { window.print(); });
      $("#inv-copy").addEventListener("click", function () {
        var t = "TAX INVOICE INV-" + q.ref + "\n" + S.business.name + "\nABN " + S.business.abn + "\nDate: " + today + "\n\nBill to: " + q.name + ", " + (q.suburb || "") + " VIC " + (q.postcode || "") + "\n" +
          (S.depositPercent || 10) + "% deposit: $" + dep.toFixed(2) + " inc GST (GST $" + gst.toFixed(2) + ")\n\nPayment by EFT\n" + eftView();
        copyText(t, "Invoice copied");
      });
      $("#inv-save-eft").addEventListener("click", function () {
        S.eft.accountName = $("#inv-name").value.trim(); S.eft.bsb = $("#inv-bsb").value.trim(); S.eft.accountNumber = $("#inv-acc").value.trim();
        saveSettings(S); fillSettings(); toast("EFT details saved");
      });
      $("#invoice-area").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /* ----- installers ----- */
    function badges(i) {
      var b = "";
      b += '<span class="badge grey">REC ' + esc(i.rec || "—") + '</span> ';
      b += '<span class="badge grey">SAA ' + esc(i.saa || "—") + '</span> ';
      if (i.netcc === "Yes") b += '<span class="badge">NETCC Approved Seller</span> ';
      if (i.solarVic === "Yes") b += '<span class="badge blue">Solar Vic Retailer</span> ';
      if (i.pliExpiry) {
        var exp = new Date(i.pliExpiry), soon = exp < new Date();
        b += '<span class="badge ' + (soon ? "t3" : "grey") + '">PLI ' + (soon ? "expired " : "to ") + esc(fmtDate(i.pliExpiry)) + '</span> ';
      }
      return b;
    }
    function renderInstallers() {
      renderStats();
      var list = getInstallers();
      var tb = $("#installer-rows");
      tb.innerHTML = list.map(function (i) {
        return '<tr><td><strong>' + esc(i.ref) + '</strong>' + (i.seeded ? '<br><span class="small muted">sample</span>' : "") + '</td><td><strong>' + esc(i.company) + '</strong><br><span class="small muted">' + esc(i.contactName) + ' · ' + esc(i.email) + ' · ' + esc(i.phone) + '</span><br><span class="small muted">ABN ' + esc(i.abn) + '</span><br>' + badges(i) + '</td>' +
          '<td class="small">' + esc(i.regions) + '<br>' + esc(i.capabilities) + '<br><em>' + esc(i.preference) + '</em></td>' +
          '<td><select class="inst-status" data-ref="' + esc(i.ref) + '" aria-label="Status for ' + esc(i.company) + '">' + opt(D.INSTALLER_STATUSES, i.status || "Pending Review") + '</select></td>' +
          '<td><button type="button" class="btn btn-outline btn-sm inst-del" data-ref="' + esc(i.ref) + '">Remove</button></td></tr>';
      }).join("") || '<tr><td colspan="5" class="muted">No installers yet.</td></tr>';
      $$(".inst-status", tb).forEach(function (s) {
        s.addEventListener("change", function () {
          var all = getInstallers();
          all.forEach(function (i) { if (i.ref === s.getAttribute("data-ref")) i.status = s.value; });
          saveInstallers(all); renderInstallers();
          toast(s.value === "Approved" ? "Approved — now selectable in the Quote Queue" : "Status updated");
        });
      });
      $$(".inst-del", tb).forEach(function (b) {
        b.addEventListener("click", function () {
          var ref = b.getAttribute("data-ref");
          if (!confirm("Remove " + ref + "?")) return;
          saveInstallers(getInstallers().filter(function (i) { return i.ref !== ref; })); renderInstallers();
        });
      });
    }
    var addForm = $("#add-installer-form");
    if (addForm) addForm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!addForm.checkValidity()) { addForm.reportValidity(); return; }
      var list = getInstallers();
      var f = function (id) { var el = $("#" + id); return el ? el.value.trim() : ""; };
      list.push({
        ref: nextInstallerRef(list), createdAt: new Date().toISOString(),
        company: f("a-company"), abn: f("a-abn"), contactName: f("a-contact"), email: f("a-email"), phone: f("a-phone"),
        rec: f("a-rec"), saa: f("a-saa"), netcc: f("a-netcc"), solarVic: f("a-solarvic"), pliExpiry: f("a-pli"),
        regions: f("a-regions"), capabilities: f("a-capabilities"), preference: f("a-preference"),
        status: f("a-status") || "Approved", notes: ""
      });
      saveInstallers(list); addForm.reset(); renderInstallers(); toast("Installer partner added");
    });

    /* ----- settings ----- */
    function fillSettings() {
      S = getSettings();
      $$("[data-setting]").forEach(function (inp) {
        var path = inp.getAttribute("data-setting").split("."), o = S;
        path.forEach(function (p) { o = o ? o[p] : undefined; });
        inp.value = o == null ? "" : o;
      });
    }
    function buildSettingsForm() {
      var host = $("#settings-fields"); if (!host) return;
      function group(title, items) {
        return '<div class="card"><h3>' + title + '</h3>' + items.map(function (it) {
          var type = it.text ? "text" : "number";
          return '<div class="kv"><label for="s-' + it.path.replace(/\./g, "-") + '">' + esc(it.label) + '</label><input type="' + type + '" id="s-' + it.path.replace(/\./g, "-") + '" data-setting="' + it.path + '"' + (it.text ? "" : ' min="0" step="1"') + (it.ph ? ' placeholder="' + esc(it.ph) + '"' : "") + '></div>';
        }).join("") + '</div>';
      }
      var h = '<div class="settings-grid">';
      h += group("Base package prices (inc GST)", Object.keys(D.DEFAULTS.packages).map(function (k) { return { path: "packages." + k + ".price", label: D.DEFAULTS.packages[k].label }; }));
      var sur = [];
      ["roof", "storeys", "pitch", "splits", "switchboard"].forEach(function (cat) {
        Object.keys(D.DEFAULTS[cat]).forEach(function (k) { sur.push({ path: cat + "." + k + ".price", label: D.DEFAULTS[cat][k].label }); });
      });
      h += group("Complexity surcharges", sur);
      h += group("Add-ons", Object.keys(D.DEFAULTS.addons).map(function (k) { return { path: "addons." + k + ".price", label: D.DEFAULTS.addons[k].label }; }));
      h += group("Rebates &amp; deposit", [
        { path: "stcPrice", label: "STC value ($ per STC)" },
        { path: "solarVicRebate", label: "Solar Victoria rebate ($)" },
        { path: "depositPercent", label: "Deposit (%)" }
      ]);
      h += group("EFT bank details &amp; contact", [
        { path: "eft.accountName", label: "Account name", text: true, ph: "Account name" },
        { path: "eft.bsb", label: "BSB", text: true, ph: "000-000" },
        { path: "eft.accountNumber", label: "Account number", text: true, ph: "Account number" },
        { path: "eft.contactEmail", label: "Contact email", text: true, ph: "Contact email for quote emails" }
      ]);
      h += '</div>';
      host.innerHTML = h;
      fillSettings();
    }
    var saveBtn = $("#settings-save");
    if (saveBtn) saveBtn.addEventListener("click", function () {
      var s = getSettings();
      $$("[data-setting]").forEach(function (inp) {
        var path = inp.getAttribute("data-setting").split("."), o = s;
        for (var i = 0; i < path.length - 1; i++) o = o[path[i]];
        var last = path[path.length - 1];
        o[last] = inp.type === "number" ? num(inp.value, 0) : inp.value.trim();
      });
      saveSettings(s); S = s; toast("Settings saved");
    });
    var resetBtn = $("#settings-reset");
    if (resetBtn) resetBtn.addEventListener("click", function () {
      if (!confirm("Reset pricing and EFT settings to defaults?")) return;
      try { localStorage.removeItem(KEYS.settings); } catch (e) {}
      S = getSettings(); fillSettings(); toast("Settings reset to defaults");
    });
    var exportBtn = $("#data-export");
    if (exportBtn) exportBtn.addEventListener("click", function () {
      var blob = new Blob([JSON.stringify({ quotes: getQuotes(), installers: getInstallers(), settings: getSettings() }, null, 2)], { type: "application/json" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "truegrid-portal-backup.json"; a.click();
    });

    var qf = $("#queue-filter"); if (qf) qf.addEventListener("change", renderQueue);
    buildSettingsForm();
    renderQueue(); renderDetail(); renderInstallers();
  }

  document.addEventListener("DOMContentLoaded", function () {
    initNav();
    initBuilder();
    initCalculator();
    initInstallerForm();
    initAdmin();
  });

  window.TG = { calcQuote: calcQuote, getSettings: getSettings, getQuotes: getQuotes, getInstallers: getInstallers };
})();
