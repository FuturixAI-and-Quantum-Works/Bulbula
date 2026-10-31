import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { schema } from "@voxai/db";
import { contactSearchCondition } from "./contact-search";

const dialect = new PgDialect();
const columns = schema.campaignContact;

function render(search: string) {
  const condition = contactSearchCondition(columns, search);
  assert.notEqual(condition, undefined);
  if (condition === undefined) throw new Error("unreachable");
  return dialect.sqlToQuery(condition);
}

describe("contactSearchCondition", () => {
  it("adds no condition for an empty search", () => {
    assert.equal(contactSearchCondition(columns, ""), undefined);
  });

  it("matches the number or the values of the contact's columns, never their names", () => {
    const query = render("Priya");
    assert.match(query.sql, /"to_number" ilike/);
    assert.match(query.sql, /jsonb_each_text\("campaign_contact"\."variables"\) as cell/);
    assert.match(query.sql, /cell\.value ilike/);
    assert.doesNotMatch(query.sql, /::text/);
    assert.doesNotMatch(query.sql, /cell\.key/);
    assert.deepEqual(query.params, ["%Priya%", "%Priya%"]);
  });

  it("escapes LIKE wildcards, so 50% is not a request for every row with a 50 in it", () => {
    assert.deepEqual(render("50%_").params, ["%50\\%\\_%", "%50\\%\\_%"]);
  });
});
