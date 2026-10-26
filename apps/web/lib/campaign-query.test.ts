import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONTACT_PAGE_SIZE,
  pageWindow,
  parseCampaignListQuery,
  parseContactListQuery,
} from "./campaign-query";

describe("parseCampaignListQuery", () => {
  it("falls back to the default view for values it does not recognise", () => {
    const query = parseCampaignListQuery({ status: "bogus", sort: "sideways", q: "  diwali " });
    assert.deepEqual(query, { search: "diwali", status: undefined, sort: "newest" });
  });

  it("keeps a known status and sort", () => {
    const query = parseCampaignListQuery({ status: "paused", sort: "name" });
    assert.equal(query.status, "paused");
    assert.equal(query.sort, "name");
  });
});

describe("parseContactListQuery", () => {
  it("treats a bad page as the first", () => {
    assert.equal(parseContactListQuery({ page: "-3" }).page, 1);
    assert.equal(parseContactListQuery({ page: "abc" }).page, 1);
    assert.equal(parseContactListQuery({ page: "4" }).page, 4);
  });

  it("ignores an unknown state rather than showing an empty table", () => {
    assert.equal(parseContactListQuery({ state: "in_progress" }).state, undefined);
    assert.equal(parseContactListQuery({ state: "dialing" }).state, "dialing");
  });

  it("reads an outcome key, and ignores one that could not be a key", () => {
    assert.equal(parseContactListQuery({ outcome: "promised_to_pay" }).outcome, "promised_to_pay");
    assert.equal(parseContactListQuery({ outcome: "'; drop table" }).outcome, undefined);
    assert.equal(parseContactListQuery({}).outcome, undefined);
  });
});

describe("pageWindow", () => {
  it("clamps a page past the end to the last page", () => {
    const window = pageWindow({ page: 9, total: CONTACT_PAGE_SIZE * 2 + 1 });
    assert.equal(window.page, 3);
    assert.equal(window.from, CONTACT_PAGE_SIZE * 2 + 1);
    assert.equal(window.to, CONTACT_PAGE_SIZE * 2 + 1);
  });

  it("reports an empty list as zero rows on one page", () => {
    const window = pageWindow({ page: 1, total: 0 });
    assert.deepEqual([window.from, window.to, window.pageCount], [0, 0, 1]);
  });
});
