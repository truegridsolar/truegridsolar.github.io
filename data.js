/* TrueGrid Solar & Storage — default data, pricing & rebate rules.
   All prices AUD inc GST. All prices and rebates are indicative only. */
(function () {
  "use strict";

  var DEFAULTS = {
    version: 1,
    business: {
      name: "TrueGrid Solar & Storage",
      abn: "58 228 905 907",
      location: "Melbourne, Victoria, Australia",
      social: "@truegridsolarandstorage"
    },
    eft: {
      accountName: "",
      bsb: "",
      accountNumber: "",
      contactEmail: ""
    },
    depositPercent: 10,
    stcPrice: 38,
    zone: "Melbourne Zone 4 (zone rating 1.185)",
    solarStc: {
      "6.6": { y2026: 39, y2027: 31 },
      "10": { y2026: 59, y2027: 47 },
      "13.2": { y2026: 78, y2027: 62 }
    },
    batteryStc: {
      before2027: 6.8,
      from20270101: 5.7,
      from20270401: 5.0
    },
    solarVicRebate: 1400,
    solarVicLoan: 1400,
    packages: {
      solar66: { label: "6.6kW Tier 1 Solar", kw: 6.6, batteryKwh: 0, price: 7790 },
      solar10: { label: "10kW Tier 1 Solar", kw: 10, batteryKwh: 0, price: 11390 },
      solar132: { label: "13.2kW Tier 1 Solar", kw: 13.2, batteryKwh: 0, price: 14790 },
      sb66: { label: "6.6kW Solar + 10kWh Battery", kw: 6.6, batteryKwh: 10, price: 19990 },
      sb10: { label: "10kW Solar + 13.5kWh Battery", kw: 10, batteryKwh: 13.5, price: 24990 },
      sb132: { label: "13.2kW Solar + 13.5kWh Battery", kw: 13.2, batteryKwh: 13.5, price: 28390 },
      addon10: { label: "10kWh Battery Add-On (existing solar)", kw: 0, batteryKwh: 10, price: 11990 },
      addon135: { label: "13.5kWh Battery Add-On (existing solar)", kw: 0, batteryKwh: 13.5, price: 13990 },
      offgrid: { label: "13.2kW + 20kWh Off-Grid & Rural Kit", kw: 13.2, batteryKwh: 20, price: 36990 },
      ev7: { label: "7kW Single-Phase Smart EV Charger", kw: 0, batteryKwh: 0, price: 1850 },
      ev22: { label: "22kW Three-Phase Smart EV Charger", kw: 0, batteryKwh: 0, price: 2450 }
    },
    roof: {
      colorbond: { label: "Colorbond / tin", price: 0 },
      concrete: { label: "Concrete tile", price: 550 },
      terracotta: { label: "Terracotta tile", price: 950 },
      slate: { label: "Slate", price: 1500 },
      kliplok: { label: "Klip-lok / standing seam", price: 350 },
      flat: { label: "Flat roof (tilt frames)", price: 900 }
    },
    storeys: {
      single: { label: "Single-storey", price: 0 },
      double: { label: "Double-storey (incl. edge protection)", price: 850 }
    },
    pitch: {
      low: { label: "Under 25°", price: 0 },
      mid: { label: "25–30°", price: 450 },
      steep: { label: "Over 30°", price: 1100 }
    },
    splits: {
      few: { label: "1–2 array splits", price: 0 },
      three: { label: "3 array splits", price: 350 },
      four: { label: "4+ array splits", price: 750 }
    },
    switchboard: {
      modern: { label: "Modern board with spare space", price: 0 },
      older: { label: "Older board / upgrade needed", price: 2200 },
      asbestos: { label: "Asbestos backing panel", price: 2800 }
    },
    addons: {
      switchboard: { label: "Full Switchboard Upgrade", price: 2200 },
      asbestos: { label: "Asbestos Meter Panel Removal", price: 2800 },
      evcharger: { label: "Smart EV Charger (7kW)", price: 1850 },
      backup: { label: "Blackout Backup Gateway", price: 1600 },
      birdproof: { label: "Solar Bird Proofing", price: 850 },
      removal: { label: "Old Solar Removal", price: 650 },
      bollard: { label: "Battery Protection Bollard", price: 350 }
    }
  };

  var GOALS = {
    solar: "Solar Only",
    solarbattery: "Solar + Battery",
    batteryaddon: "Battery Add-On",
    offgrid: "Off-Grid & Rural Kit",
    ev: "EV Charger Only"
  };

  var TIERS = {
    1: "Tier 1 — Basic Roof Sweet-Spot",
    2: "Tier 2 — Moderate Complexity",
    3: "Tier 3 — Complex / Off-Grid Site Check"
  };

  var JOB_STATUSES = ["New", "Quoted", "Approved", "Passed to Installer", "Completed"];
  var PAY_STATUSES = ["Unpaid", "Deposit Invoiced", "Deposit Paid", "Paid in Full"];
  var INSTALLER_STATUSES = ["Pending Review", "Approved", "Paused", "Declined"];

  /* Seeded sample quotes (demonstration data). */
  var SEED_QUOTES = [
    {
      ref: "TG-1001", createdAt: "2026-12-20T09:15:00+11:00", seeded: true,
      goal: "solar", postcode: "3030", suburb: "Point Cook", address: "Point Cook VIC 3030",
      bill: 520, phase: "single",
      roof: "colorbond", storeys: "single", pitch: "low", splits: "few", switchboard: "modern", siteNotes: "Single-storey Colorbond, north-facing roof.",
      addons: [], photos: {},
      name: "Sample Customer A", email: "sample.a@example.com", phone: "0400 000 001", contactTime: "Afternoon", consent: true,
      status: "Quoted", paymentStatus: "Unpaid", assignedInstaller: "", adminNotes: "Sample seeded job — Tier 1 basic roof."
    },
    {
      ref: "TG-1002", createdAt: "2026-12-22T14:40:00+11:00", seeded: true,
      goal: "solarbattery", postcode: "3122", suburb: "Hawthorn", address: "Hawthorn VIC 3122",
      bill: 780, phase: "single",
      roof: "concrete", storeys: "double", pitch: "low", splits: "few", switchboard: "modern", siteNotes: "Double-storey concrete tile, rear access via side path.",
      addons: ["backup"], photos: {},
      name: "Sample Customer B", email: "sample.b@example.com", phone: "0400 000 002", contactTime: "Evening", consent: true,
      status: "New", paymentStatus: "Unpaid", assignedInstaller: "", adminNotes: "Sample seeded job — Tier 2 moderate complexity."
    },
    {
      ref: "TG-1003", createdAt: "2026-12-24T11:05:00+11:00", seeded: true,
      goal: "offgrid", postcode: "3937", suburb: "Red Hill South", address: "Red Hill South VIC 3937",
      bill: 900, phase: "single",
      roof: "colorbond", storeys: "single", pitch: "mid", splits: "three", switchboard: "modern", siteNotes: "Rural property, long driveway, generator currently used.",
      addons: ["bollard"], photos: {},
      name: "Sample Customer C", email: "sample.c@example.com", phone: "0400 000 003", contactTime: "Morning", consent: true,
      status: "New", paymentStatus: "Unpaid", assignedInstaller: "", adminNotes: "Sample seeded job — Tier 3 off-grid site check required."
    }
  ];

  /* Sample placeholder installer roster. Replace with real vetted partners in the Operator Portal. */
  var SEED_INSTALLERS = [
    {
      ref: "INST-001", seeded: true, createdAt: "2026-12-18T10:00:00+11:00",
      company: "Sample Installer Partner A (placeholder)", abn: "00 000 000 000", contactName: "Placeholder Contact A",
      email: "partner.a@example.com", phone: "0400 100 001", rec: "REC-XXXXX", saa: "SAA-XXXXX",
      netcc: "Yes", solarVic: "Yes", pliExpiry: "2027-06-30",
      regions: "Melbourne West, Wyndham, Geelong", capabilities: "Solar PV, batteries, EV chargers — Colorbond & tile",
      preference: "Subcontract installation", status: "Approved", notes: "Placeholder roster entry for demonstration."
    },
    {
      ref: "INST-002", seeded: true, createdAt: "2026-12-18T10:05:00+11:00",
      company: "Sample Installer Partner B (placeholder)", abn: "00 000 000 000", contactName: "Placeholder Contact B",
      email: "partner.b@example.com", phone: "0400 100 002", rec: "REC-XXXXX", saa: "SAA-XXXXX",
      netcc: "No", solarVic: "No", pliExpiry: "2027-09-30",
      regions: "Inner East, Bayside, South East", capabilities: "Solar PV, battery retrofit, switchboard upgrades, double-storey",
      preference: "Subcontract installation", status: "Approved", notes: "Placeholder roster entry for demonstration."
    },
    {
      ref: "INST-003", seeded: true, createdAt: "2026-12-19T16:20:00+11:00",
      company: "Sample Installer Partner C (placeholder)", abn: "00 000 000 000", contactName: "Placeholder Contact C",
      email: "partner.c@example.com", phone: "0400 100 003", rec: "REC-XXXXX", saa: "SAA-XXXXX",
      netcc: "Yes", solarVic: "No", pliExpiry: "2027-03-31",
      regions: "Mornington Peninsula, Bass Coast, Gippsland", capabilities: "Off-grid & hybrid systems, rural properties",
      preference: "Both", status: "Pending Review", notes: "Placeholder roster entry for demonstration."
    }
  ];

  window.TG_DATA = {
    DEFAULTS: DEFAULTS,
    GOALS: GOALS,
    TIERS: TIERS,
    JOB_STATUSES: JOB_STATUSES,
    PAY_STATUSES: PAY_STATUSES,
    INSTALLER_STATUSES: INSTALLER_STATUSES,
    SEED_QUOTES: SEED_QUOTES,
    SEED_INSTALLERS: SEED_INSTALLERS,
    KEYS: { quotes: "tg_quotes_v1", installers: "tg_installers_v1", settings: "tg_settings_v1" }
  };
})();
