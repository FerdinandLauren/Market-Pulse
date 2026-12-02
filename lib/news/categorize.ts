/**
 * Categorisation and relevance scoring.
 *
 * Both are lexical and deterministic — no LLM. The AI stage later reads the article and
 * extracts verified facts; this stage only decides "is this property news, which desk,
 * and how much does it matter to a first-time buyer". Keeping it deterministic means it
 * is testable, reproducible, and cannot hallucinate.
 */
import type { NewsCategory } from "@/lib/types";

interface CategoryRule {
  category: NewsCategory;
  /** Weighted terms. Higher weight = stronger signal for this desk. */
  terms: Array<[string, number]>;
}

/**
 * Order matters: the first category whose score clears `CATEGORY_MIN_SCORE` wins, so
 * financing and policy (the most actionable for a buyer) are tested before generic
 * residential trends.
 */
const CATEGORY_RULES: CategoryRule[] = [
  {
    category: "kpr-financing",
    terms: [
      ["kpr", 5],
      ["bunga kpr", 6],
      ["suku bunga", 3],
      ["down payment", 4],
      ["uang muka", 4],
      ["dp rumah", 4],
      ["cicilan", 3],
      ["angsuran", 3],
      ["tenor", 3],
      ["kredit rumah", 5],
      ["kredit pemilikan", 5],
      ["mortgage", 4],
      ["bank indonesia", 2],
      ["bi rate", 3],
      ["likuiditas", 2],
      ["provisi", 2],
      ["plafon", 2],
      ["refinancing", 3],
    ],
  },
  {
    category: "government-housing-policy",
    terms: [
      ["subsidi", 4],
      ["rumah subsidi", 6],
      ["bantuan", 2],
      ["insentif", 4],
      ["ppn", 3],
      ["ppnbm", 4],
      ["pajak", 2],
      ["regulasi", 3],
      ["peraturan", 3],
      ["kebijakan", 3],
      ["pemerintah", 2],
      ["kementerian", 2],
      ["pupr", 4],
      ["perumahan rakyat", 5],
      ["program perumahan", 5],
      ["apbn", 3],
      ["ojk", 2],
      ["flpp", 6],
      ["tapper", 3],
      ["ssb", 3],
      ["bank tanah", 4],
    ],
  },
  {
    category: "property-prices-affordability",
    terms: [
      ["harga rumah", 6],
      ["harga properti", 6],
      ["kenaikan harga", 3],
      ["inflasi properti", 4],
      ["daya beli", 5],
      ["keterjangkauan", 5],
      ["affordability", 4],
      ["pasokan", 3],
      ["permintaan", 3],
      ["supply", 2],
      ["demand", 2],
      ["indeks harga", 4],
      ["survei harga", 4],
      ["harga tanah", 4],
      ["mahal", 2],
      ["nilai properti", 4],
      ["apresiasi", 3],
      ["overprice", 4],
    ],
  },
  {
    category: "residential-housing-trends",
    terms: [
      ["apartemen", 4],
      ["rumah tapak", 5],
      ["landed", 3],
      ["cluster", 2],
      ["perumahan", 4],
      ["developer", 3],
      ["pengembang", 3],
      ["hunian", 3],
      ["residensial", 4],
      ["tren hunian", 5],
      ["gaya hidup", 2],
      ["co-living", 3],
      ["sewa", 2],
      ["kontrakan", 2],
      ["kos", 2],
      ["smart home", 3],
      ["green building", 3],
      ["properti komersial", 2],
    ],
  },
];

/** Generic property vocabulary — presence here makes an article property-adjacent at all. */
const PROPERTY_TERMS: Array<[string, number]> = [
  ["properti", 4],
  ["rumah", 3],
  ["hunian", 3],
  ["perumahan", 3],
  ["apartemen", 3],
  ["kpr", 3],
  ["tanah", 2],
  ["developer", 2],
  ["pengembang", 2],
  ["real estate", 3],
  ["residensial", 3],
  ["subsidi", 2],
  ["sewa", 1],
  ["bangunan", 2],
  ["konstruksi", 1],
  ["infrastruktur", 1],
];

/** Audience-fit vocabulary: what a 23–30 first-time buyer actually cares about. */
const BUYER_TERMS: Array<[string, number]> = [
  ["pertama", 2],
  ["milennial", 2],
  ["milenial", 2],
  ["gen z", 2],
  ["generasi muda", 2],
  ["usia produktif", 2],
  ["gaji", 2],
  ["penghasilan", 2],
  ["dp", 2],
  ["cicilan", 2],
  ["nabung", 2],
  ["tabungan", 1],
  ["daya beli", 2],
  ["murah", 1],
  ["terjangkau", 2],
  ["subsidi", 2],
];

const CATEGORY_MIN_SCORE = 4;

function normalise(text: string): string {
  return ` ${text.toLowerCase().replace(/\s+/g, " ").trim()} `;
}

function scoreTerms(haystack: string, terms: Array<[string, number]>): number {
  let score = 0;
  for (const [term, weight] of terms) {
    if (haystack.includes(term)) score += weight;
  }
  return score;
}

export interface CategorisationResult {
  category: NewsCategory;
  relevanceScore: number;
  isRelevant: boolean;
  matchedTerms: string[];
}

/**
 * Assign a category and a 0–100 relevance score.
 *
 * An article is relevant when it is property-related at all AND scores at least
 * `MIN_RELEVANCE`. Everything else is stored but flagged irrelevant, so the dashboard can
 * show "collected vs relevant" honestly instead of hiding what was discarded.
 */
export const MIN_RELEVANCE = 40;

export function categorise(input: {
  title: string;
  description: string;
}): CategorisationResult {
  const haystack = normalise(`${input.title} ${input.description} ${input.title}`);

  const propertyScore = scoreTerms(haystack, PROPERTY_TERMS);
  const buyerScore = scoreTerms(haystack, BUYER_TERMS);

  let best: { category: NewsCategory; score: number; matched: string[] } = {
    category: "residential-housing-trends",
    score: 0,
    matched: [],
  };

  for (const rule of CATEGORY_RULES) {
    const matched: string[] = [];
    let score = 0;
    for (const [term, weight] of rule.terms) {
      if (haystack.includes(term)) {
        score += weight;
        matched.push(term);
      }
    }
    if (score > best.score) best = { category: rule.category, score, matched };
  }

  // Base relevance from property signal, lifted by buyer-facing signal.
  let relevance = Math.min(100, propertyScore * 8 + buyerScore * 4 + best.score * 3);

  // A property article with no buyer angle is still worth collecting, but it should not
  // outrank one that speaks to the audience directly.
  if (propertyScore === 0) relevance = Math.min(relevance, 20);

  const category = best.score >= CATEGORY_MIN_SCORE ? best.category : "residential-housing-trends";
  const isRelevant = propertyScore > 0 && relevance >= MIN_RELEVANCE;

  return {
    category,
    relevanceScore: Math.round(relevance),
    isRelevant,
    matchedTerms: best.matched,
  };
}

/** Human-readable reason an item was kept or dropped — surfaced in the UI and tests. */
export function relevanceReason(result: CategorisationResult): string {
  if (result.isRelevant) {
    return `Matched ${result.matchedTerms.slice(0, 3).join(", ") || "property vocabulary"}`;
  }
  return "No property signal for the target audience";
}
