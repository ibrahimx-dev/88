export interface BrandFilterTarget {
  id: string;
  brand_name: string;
  instagram_handle?: string | null;
}

export interface BrandMatchCandidate {
  brandAccountId?: string | null;
  brandName?: string | null;
  instagramHandle?: string | null;
}

function normalizeHandle(value: string | null | undefined): string {
  return (value ?? "").replace(/^@/, "").trim().toLowerCase();
}

/**
 * Matches a Reel entry against a selected brand using:
 * 1. Exact `brand_account_id` match (primary stable ID)
 * 2. Case-insensitive `brand_name` fallback (for legacy/unlinked rows)
 * 3. Normalized `instagram_handle` fallback (without leading `@`)
 */
export function matchesBrandFilter(
  candidate: BrandMatchCandidate,
  brand: BrandFilterTarget
): boolean {
  if (candidate.brandAccountId && candidate.brandAccountId === brand.id) {
    return true;
  }

  const targetName = brand.brand_name.trim().toLowerCase();
  if (
    targetName &&
    candidate.brandName &&
    candidate.brandName.trim().toLowerCase() === targetName
  ) {
    return true;
  }

  const targetHandle = normalizeHandle(brand.instagram_handle);
  const candidateHandle = normalizeHandle(candidate.instagramHandle);
  if (targetHandle && candidateHandle && candidateHandle === targetHandle) {
    return true;
  }

  return false;
}
