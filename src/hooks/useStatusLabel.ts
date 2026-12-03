import { useCallback } from "react";
import { STATUS_LABELS, type CaseRecord } from "../types/case";
import { useCases } from "../store/CaseStore";
import { isPhoneCase } from "../selectors/origin";
import { phoneStatusLabel } from "../selectors/phoneStatus";

/** Status label for any case: phone wording for phone cases, the unchanged demonstration labels otherwise. */
export function useStatusLabel(): (caseRecord: Pick<CaseRecord, "id" | "status" | "origin">) => string {
  const { phoneReview } = useCases();
  return useCallback(
    (caseRecord) => (isPhoneCase(caseRecord) ? phoneStatusLabel(caseRecord, phoneReview) : STATUS_LABELS[caseRecord.status]),
    [phoneReview],
  );
}
