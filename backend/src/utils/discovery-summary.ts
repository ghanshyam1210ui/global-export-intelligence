import type { DiscoverySearch } from '@prisma/client';
import { z } from 'zod';

const totals = z.object({
  final: z.object({ qualified: z.number().int().nonnegative(), potential: z.number().int().nonnegative() }),
});

// Older searches only stored the total saved. Never assume all of them qualified.
export function summarizeSearch({ diagnostics, ...row }: DiscoverySearch) {
  const parsed = totals.safeParse(diagnostics);
  return {
    ...row,
    qualifiedCount: parsed.success ? parsed.data.final.qualified : null,
    potentialCount: parsed.success ? parsed.data.final.potential : null,
  };
}
