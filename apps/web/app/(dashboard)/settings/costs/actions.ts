"use server";

import type { ProviderRate } from "@voxai/core";
import { runAction } from "../../../../lib/action";
import type { ActionResult } from "../../../../lib/action-result";
import { saveWorkspaceRates } from "../../../../lib/call-costs";

/** Saves the workspace's provider rates and currency. See `saveWorkspaceRates`. */
export async function saveRates(input: {
  currency: string;
  rates: readonly ProviderRate[];
}): Promise<ActionResult<{ readonly status: "saved" }>> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can change rates." },
    },
    async (context) => {
      const result = await saveWorkspaceRates(context.db, {
        workspaceId: context.workspace.id,
        currency: input.currency,
        rates: input.rates,
      });
      if (result.status === "saved") {
        // Costs are shown on calls and campaigns, all read with these rates.
        context.revalidate("/", "layout");
      }
      return result;
    },
  );
}
