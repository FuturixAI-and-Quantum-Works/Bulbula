import {
  campaignStatuses,
  contactStatuses,
  type CampaignStatus,
  type ContactStatus,
} from "@voxai/core";

/**
 * What the campaign pages read from the address bar.
 *
 * Parsed in one place so the page that queries and the control that writes agree on
 * the names, and so a hand-edited or stale URL falls back to the default view instead
 * of throwing. Every value is optional in the URL and total in the result.
 */

type RawParams = Readonly<Record<string, string | string[] | undefined>>;

function first(params: RawParams, key: string): string {
  const value = params[key];
  const single = Array.isArray(value) ? value[0] : value;
  return (single ?? "").trim();
}

export const campaignSorts = ["newest", "oldest", "name"] as const;
export type CampaignSort = (typeof campaignSorts)[number];

export const campaignSortLabels = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name, A to Z",
} as const satisfies Record<CampaignSort, string>;

export type CampaignListQuery = {
  readonly search: string;
  readonly status: CampaignStatus | undefined;
  readonly sort: CampaignSort;
};

export function parseCampaignListQuery(params: RawParams): CampaignListQuery {
  const status = campaignStatuses.find((candidate) => candidate === first(params, "status"));
  const sort = campaignSorts.find((candidate) => candidate === first(params, "sort"));
  return { search: first(params, "q").slice(0, 100), status, sort: sort ?? "newest" };
}

/** Whether the list is narrowed at all, which decides if "Clear filters" is offered. */
export function isCampaignListFiltered(query: CampaignListQuery): boolean {
  return query.search !== "" || query.status !== undefined;
}

/** Contacts shown per page on the campaign detail page. */
export const CONTACT_PAGE_SIZE = 50;

export type ContactListQuery = {
  readonly search: string;
  readonly state: ContactStatus | undefined;
  /**
   * An outcome key, to list the contacts whose latest call ended that way. Not checked
   * against the campaign's outcomes here, which this module cannot see; an unknown key
   * simply matches nothing.
   */
  readonly outcome: string | undefined;
  /** One-based. */
  readonly page: number;
};

export function parseContactListQuery(params: RawParams): ContactListQuery {
  const state = contactStatuses.find((candidate) => candidate === first(params, "state"));
  const page = Number.parseInt(first(params, "page"), 10);
  const outcome = first(params, "outcome");
  return {
    search: first(params, "q").slice(0, 100),
    state,
    outcome: /^[a-z][a-z0-9_]{0,39}$/.test(outcome) ? outcome : undefined,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/**
 * Clamps a requested page to the pages that exist, and says which rows it covers.
 *
 * A bookmarked page 9 of a list that has since shrunk to 3 shows the last page rather
 * than an empty table that looks like the campaign lost its contacts.
 */
export function pageWindow(params: { readonly page: number; readonly total: number }) {
  const pageCount = Math.max(1, Math.ceil(params.total / CONTACT_PAGE_SIZE));
  const page = Math.min(params.page, pageCount);
  const offset = (page - 1) * CONTACT_PAGE_SIZE;
  const from = params.total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + CONTACT_PAGE_SIZE, params.total);
  return { page, pageCount, offset, from, to } as const;
}
