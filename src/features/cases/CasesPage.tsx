import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "../../components/layout/PageHeader";
import { CaseTable } from "../../components/data-display/CaseTable";
import { CaseSearch } from "../../components/forms/CaseSearch";
import { CaseFilters, type StatusFilter } from "../../components/forms/CaseFilters";
import { Button } from "../../components/buttons/Button";
import { useCases } from "../../store/CaseStore";
import { CATEGORIES, JURISDICTIONS } from "../../data/cases";
import { CaseDataNote, PhoneIntakeStatus } from "../../components/feedback/PhoneIntakeStatus";
import { caseSearchText, caseTotalLabel, originCounts } from "../../selectors/origin";

type SortKey = "updated-desc" | "updated-asc" | "created-desc" | "created-asc" | "reference-asc" | "reference-desc";

const SORT_LABELS: Record<SortKey, string> = {
  "updated-desc": "Updated: newest first",
  "updated-asc": "Updated: oldest first",
  "created-desc": "Created: newest first",
  "created-asc": "Created: oldest first",
  "reference-asc": "Reference: A–Z",
  "reference-desc": "Reference: Z–A",
};

export function CasesPage() {
  const { cases, counts } = useCases();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const [status, setStatus] = useState<StatusFilter>("All");
  const [category, setCategory] = useState("All categories");
  const [jurisdiction, setJurisdiction] = useState("All jurisdictions");
  const [sort, setSort] = useState<SortKey>("updated-desc");

  // Keep the search box in sync when arriving from the top-bar search
  // (state adjusted during render rather than in an effect).
  const urlQuery = searchParams.get("q") ?? "";
  const [lastUrlQuery, setLastUrlQuery] = useState(urlQuery);
  if (urlQuery !== lastUrlQuery) {
    setLastUrlQuery(urlQuery);
    setQuery(urlQuery);
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = cases.filter((c) => {
      if (status !== "All" && c.status !== status) return false;
      if (category !== "All categories" && c.category !== category) return false;
      if (jurisdiction !== "All jurisdictions" && c.jurisdiction !== jurisdiction) return false;
      if (!q) return true;
      return caseSearchText(c).includes(q);
    });

    list = [...list].sort((a, b) => {
      switch (sort) {
        case "updated-desc":
          return b.updated.localeCompare(a.updated);
        case "updated-asc":
          return a.updated.localeCompare(b.updated);
        case "created-desc":
          return b.created.localeCompare(a.created);
        case "created-asc":
          return a.created.localeCompare(b.created);
        case "reference-asc":
          return a.id.localeCompare(b.id);
        case "reference-desc":
          return b.id.localeCompare(a.id);
      }
    });

    return list;
  }, [cases, query, status, category, jurisdiction, sort]);

  // Demonstration options first, in their existing order, then any values that
  // only phone intake cases use.
  const categories = useMemo(() => [...new Set([...CATEGORIES, ...cases.map((c) => c.category)])], [cases]);
  const jurisdictions = useMemo(() => [...new Set([...JURISDICTIONS, ...cases.map((c) => c.jurisdiction)])], [cases]);
  const phoneCount = originCounts(cases).phone;

  const hasFilters = query.trim() !== "" || status !== "All" || category !== "All categories" || jurisdiction !== "All jurisdictions";

  function clearFilters() {
    setQuery("");
    setStatus("All");
    setCategory("All categories");
    setJurisdiction("All jurisdictions");
  }

  const clearButton = (
    <Button variant="alt" size="sm" onClick={clearFilters}>
      Clear filters
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Cases"
        subtitle="Every case on the Lagos desk. Customer names are shortened to initials."
        breadcrumb={[{ label: "Cases" }]}
      />
      <CaseDataNote phoneCount={phoneCount} />
      <PhoneIntakeStatus phoneCount={phoneCount} />

      <div className="filter-bar" role="search" aria-label="Filter cases">
        <div className="filter-row">
          <CaseSearch value={query} onChange={setQuery} />
          <div className="filter-selects">
            <label className="sr" htmlFor="category-filter">
              Complaint category
            </label>
            <select id="category-filter" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option>All categories</option>
              {categories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <label className="sr" htmlFor="jurisdiction-filter">
              Jurisdiction
            </label>
            <select id="jurisdiction-filter" value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)}>
              <option>All jurisdictions</option>
              {jurisdictions.map((j) => (
                <option key={j}>{j}</option>
              ))}
            </select>
            <label className="sr" htmlFor="sort-select">
              Sort cases
            </label>
            <select id="sort-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                <option key={k} value={k}>
                  {SORT_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="filter-row filter-row-status">
          <CaseFilters value={status} onChange={setStatus} counts={counts} total={cases.length} />
          <p className="result-count" aria-live="polite">
            Showing {filtered.length} of {caseTotalLabel(cases)}
            {hasFilters ? (
              <>
                {" · "}
                <button type="button" className="text-button" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            ) : null}
          </p>
        </div>
      </div>

      <div className="table-panel">
        <CaseTable
          cases={filtered}
          caption="Cases matching the current filters"
          emptyTitle="No cases match these filters"
          emptyMessage="Try a different search, or clear the filters to see every case."
          emptyAction={clearButton}
        />
      </div>
    </>
  );
}
