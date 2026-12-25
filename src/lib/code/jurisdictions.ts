/**
 * Building-regulations jurisdictions.
 *
 * Every project names the UK nation whose building regulations it is designed
 * against (`projects.meta.region`). This module is the single registry of what
 * Plinth knows about each nation: the legislation cited, the guidance held,
 * what is missing and where the official sources live. Only regions with
 * `coverage === "full"` can be checked end to end; `"partial"` regions can be
 * checked against the legislation alone, and `"none"` regions are refused
 * outright – a design is never reported as passing for a region Plinth does
 * not cover.
 *
 * No statutory text lives here. Passages are ingested separately with their
 * source, edition, date and URL; these entries carry only the bibliographic
 * facts the interface needs to state the basis of a report honestly.
 *
 * The codes ("E", "W", "S", "NI") match the `country` vocabulary of the
 * upstream corpus so retrieval and the rule engine share one filter.
 */

export type RegionCode = "E" | "W" | "S" | "NI";

export const REGION_CODES: readonly RegionCode[] = ["E", "W", "S", "NI"];

/** Region assumed when a project has none stored (projects created before regions existed). */
export const DEFAULT_REGION: RegionCode = "E";

/** How far Plinth can check a design in this region. */
export type RegionCoverage = "full" | "partial" | "none";

export interface RegionLaw {
  /** Short name of the instrument. */
  instrument: string;
  /** Statutory citation, e.g. "SI 2010/2214". */
  citation: string;
  /** Extent of the instrument and anything region-specific it contains. */
  applies: string;
  url: string;
}

export interface RegionGuidance {
  /** Short document id used across the app, e.g. "ADB". */
  id: string;
  title: string;
  edition: string;
  url: string;
}

export interface RegionLink {
  label: string;
  url: string;
}

export interface Region {
  code: RegionCode;
  name: string;
  coverage: RegionCoverage;
  /** Short state shown in pickers and headers. */
  statusLabel: string;
  /** One-sentence description of the legal basis and what can be checked. */
  summary: string;
  /** Stated basis of the project, printed on the drawing cover. */
  basis: string;
  law: RegionLaw[];
  /** Guidance in the library that checks cite. */
  guidance: RegionGuidance[];
  /** Official material Plinth does not hold (yet) for this region. */
  notHeld: string[];
  /** Verified official pages for the region's legislation and guidance. */
  links: RegionLink[];
  /** Caveat shown beside the region wherever it is selected: what a result does and does not mean. */
  note: string;
}

const BR2010_URL = "https://www.legislation.gov.uk/uksi/2010/2214/contents";

const ENGLAND: Region = {
  code: "E",
  name: "England",
  coverage: "full",
  statusLabel: "Checks available",
  summary:
    "Checked against the Building Regulations 2010 (SI 2010/2214) as they apply in England and the English Approved Documents. Every finding names the regulation or document section it comes from.",
  basis: "England — The Building Regulations 2010 (SI 2010/2214, as amended for England)",
  law: [
    {
      instrument: "The Building Regulations 2010 (as amended for England)",
      citation: "SI 2010/2214",
      applies:
        "England; includes Part 2A higher-risk building duties introduced by the Building Safety Act 2022",
      url: BR2010_URL,
    },
  ],
  guidance: [
    {
      id: "ADA",
      title: "Approved Document A — Structure",
      edition: "2004 edition incorporating 2004, 2010 and 2013 amendments",
      url: "https://www.gov.uk/government/publications/structure-approved-document-a",
    },
    {
      id: "ADB",
      title: "Approved Document B — Fire safety (Volumes 1 and 2)",
      edition: "2019 edition incorporating 2020, 2022, 2025 and 2026 amendments",
      url: "https://www.gov.uk/government/publications/fire-safety-approved-document-b",
    },
    {
      id: "ADC",
      title: "Approved Document C — Site preparation and resistance to contaminants and moisture",
      edition: "2004 edition incorporating 2010 and 2013 amendments",
      url: "https://www.gov.uk/government/publications/site-preparation-and-resistance-to-contaminates-and-moisture-approved-document-c",
    },
    {
      id: "ADD",
      title: "Approved Document D — Toxic substances",
      edition: "2010 edition incorporating 2010 and 2013 amendments",
      url: "https://www.gov.uk/government/publications/toxic-substances-approved-document-d",
    },
    {
      id: "ADE",
      title: "Approved Document E — Resistance to the passage of sound",
      edition: "2003 edition incorporating 2004, 2010, 2013 and 2015 amendments",
      url: "https://www.gov.uk/government/publications/resistance-to-sound-approved-document-e",
    },
    {
      id: "ADF",
      title: "Approved Document F — Ventilation (Volumes 1 and 2)",
      edition: "2021 edition",
      url: "https://www.gov.uk/government/publications/ventilation-approved-document-f",
    },
    {
      id: "ADG",
      title: "Approved Document G — Sanitation, hot water safety and water efficiency",
      edition: "2015 edition incorporating 2016 and 2024 amendments",
      url: "https://www.gov.uk/government/publications/sanitation-hot-water-safety-and-water-efficiency-approved-document-g",
    },
    {
      id: "ADH",
      title: "Approved Document H — Drainage and waste disposal",
      edition: "2015 edition",
      url: "https://www.gov.uk/government/publications/drainage-and-waste-disposal-approved-document-h",
    },
    {
      id: "ADJ",
      title: "Approved Document J — Combustion appliances and fuel storage systems",
      edition: "2010 edition incorporating 2010, 2013 and 2022 amendments",
      url: "https://www.gov.uk/government/publications/combustion-appliances-and-fuel-storage-systems-approved-document-j",
    },
    {
      id: "ADK",
      title: "Approved Document K — Protection from falling, collision and impact",
      edition: "2013 edition",
      url: "https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k",
    },
    {
      id: "ADL",
      title: "Approved Document L — Conservation of fuel and power (Volumes 1 and 2)",
      edition: "2021 edition incorporating 2023 amendments",
      url: "https://www.gov.uk/government/publications/conservation-of-fuel-and-power-approved-document-l",
    },
    {
      id: "ADM",
      title: "Approved Document M — Access to and use of buildings (Volumes 1 and 2)",
      edition: "2015 editions incorporating 2016, 2020 and 2024 amendments",
      url: "https://www.gov.uk/government/publications/access-to-and-use-of-buildings-approved-document-m",
    },
    {
      id: "ADO",
      title: "Approved Document O — Overheating",
      edition: "2021 edition",
      url: "https://www.gov.uk/government/publications/overheating-approved-document-o",
    },
    {
      id: "ADP",
      title: "Approved Document P — Electrical safety (dwellings)",
      edition: "2013 edition",
      url: "https://www.gov.uk/government/publications/electrical-safety-approved-document-p",
    },
    {
      id: "ADQ",
      title: "Approved Document Q — Security (dwellings)",
      edition: "2015 edition",
      url: "https://www.gov.uk/government/publications/security-in-dwellings-approved-document-q",
    },
    {
      id: "ADR",
      title: "Approved Document R — Infrastructure for electronic communications (Volumes 1 and 2)",
      edition: "2022 edition",
      url: "https://www.gov.uk/government/publications/infrastructure-for-electronic-communications-approved-document-r",
    },
    {
      id: "ADS",
      title: "Approved Document S — Infrastructure for charging electric vehicles",
      edition: "2021 edition",
      url: "https://www.gov.uk/government/publications/infrastructure-for-charging-electric-vehicles-approved-document-s",
    },
    {
      id: "ADT",
      title: "Approved Document T — Toilet accommodation",
      edition: "2024 edition",
      url: "https://www.gov.uk/government/publications/toilet-accommodation-approved-document-t",
    },
    {
      id: "AD7",
      title: "Approved Document 7 — Materials and workmanship",
      edition: "2013 edition incorporating 2018 amendments",
      url: "https://www.gov.uk/government/publications/material-and-workmanship-approved-document-7",
    },
  ],
  notHeld: [],
  links: [
    {
      label: "Approved Documents — gov.uk",
      url: "https://www.gov.uk/government/collections/approved-documents",
    },
    {
      label: "The Building Regulations 2010 — legislation.gov.uk",
      url: BR2010_URL,
    },
  ],
  note: "Approved Documents are statutory guidance, not law: the legal requirements are in the regulations themselves, so findings cite both. The Future Homes and Buildings Standards editions of Approved Documents F and L (2026) take effect on 24 March 2027 and are not in the library yet.",
};

const WALES: Region = {
  code: "W",
  name: "Wales",
  coverage: "partial",
  statusLabel: "Partly covered",
  summary:
    "The Building Regulations 2010 apply in Wales with Welsh amendments (including the Wales-only Part 2B dutyholder duties). The Welsh Government publishes its own Approved Documents, which are not in the library yet.",
  basis: "Wales — The Building Regulations 2010 (SI 2010/2214, as amended for Wales)",
  law: [
    {
      instrument: "The Building Regulations 2010 (as amended for Wales)",
      citation: "SI 2010/2214",
      applies:
        "Wales; includes the Wales-only Part 2B dutyholder duties and Welsh wording where it differs from England",
      url: BR2010_URL,
    },
  ],
  guidance: [],
  notHeld: [
    "Approved Documents (Wales) — the Welsh Government's editions, including AD N (glazing, retained in Wales)",
  ],
  links: [
    {
      label: "Approved Documents (Wales) — gov.wales",
      url: "https://www.gov.wales/building-regulations-approved-documents",
    },
  ],
  note: "Statutory requirements can be checked against the legislation as it applies in Wales. Checks that need Approved Document guidance report a missing input rather than a pass or fail until the Welsh guidance set is loaded.",
};

const SCOTLAND: Region = {
  code: "S",
  name: "Scotland",
  coverage: "none",
  statusLabel: "Not covered yet",
  summary:
    "Scotland has its own system: the Building (Scotland) Act 2003 and Building (Scotland) Regulations 2004, with the Scottish Technical Handbooks and a building warrant process run by local authority verifiers. Plinth does not check Scottish designs yet.",
  basis:
    "Scotland — Building (Scotland) Act 2003 and Building (Scotland) Regulations 2004; not checked by Plinth",
  law: [
    {
      instrument: "Building (Scotland) Act 2003",
      citation: "ASP 2003/8",
      applies: "Scotland",
      url: "https://www.legislation.gov.uk/asp/2003/8/contents",
    },
    {
      instrument: "The Building (Scotland) Regulations 2004",
      citation: "SSI 2004/406",
      applies: "Scotland",
      url: "https://www.legislation.gov.uk/ssi/2004/406/contents",
    },
  ],
  guidance: [],
  notHeld: [
    "Scottish Technical Handbooks (Domestic and Non-domestic) and building standards procedural guidance",
  ],
  links: [
    {
      label: "Building standards — gov.scot",
      url: "https://www.gov.scot/policies/building-standards/",
    },
    {
      label: "Building (Scotland) Act 2003 — legislation.gov.uk",
      url: "https://www.legislation.gov.uk/asp/2003/8/contents",
    },
  ],
  note: "Plinth will not report any part of this design as meeting Scottish building standards. Check it against the Technical Handbooks with your verifier.",
};

const NORTHERN_IRELAND: Region = {
  code: "NI",
  name: "Northern Ireland",
  coverage: "none",
  statusLabel: "Not covered yet",
  summary:
    "Northern Ireland has its own Building Regulations (Northern Ireland) 2012 and Technical Booklets issued by the Department of Finance. Plinth does not check Northern Ireland designs yet.",
  basis:
    "Northern Ireland — The Building Regulations (Northern Ireland) 2012 (SR 2012/192); not checked by Plinth",
  law: [
    {
      instrument: "The Building Regulations (Northern Ireland) 2012",
      citation: "SR 2012/192",
      applies: "Northern Ireland",
      url: "https://www.legislation.gov.uk/nisr/2012/192/contents",
    },
  ],
  guidance: [],
  notHeld: ["Technical Booklets A–R (Department of Finance)"],
  links: [
    {
      label: "Building Regulations Technical Booklets — finance-ni.gov.uk",
      url: "https://www.finance-ni.gov.uk/articles/building-regulations-technical-booklets",
    },
    {
      label: "The Building Regulations (Northern Ireland) 2012 — legislation.gov.uk",
      url: "https://www.legislation.gov.uk/nisr/2012/192/contents",
    },
  ],
  note: "Plinth will not report any part of this design as meeting Northern Ireland building regulations. Check it against the Technical Booklets and your building control body.",
};

export const REGIONS: readonly Region[] = [ENGLAND, WALES, SCOTLAND, NORTHERN_IRELAND];

export function isRegionCode(v: unknown): v is RegionCode {
  return typeof v === "string" && (REGION_CODES as readonly string[]).includes(v);
}

/** Region record for a code, falling back to the default region when unknown. */
export function regionOf(code: RegionCode | null | undefined): Region {
  return REGIONS.find((r) => r.code === code) ?? ENGLAND;
}

export function regionName(code: RegionCode | null | undefined): string {
  return regionOf(code).name;
}

/** Options for a region picker; the coverage state is spelled out in the label. */
export function regionOptions(): { value: RegionCode; label: string }[] {
  return REGIONS.map((r) => ({ value: r.code, label: `${r.name} — ${r.statusLabel}` }));
}
