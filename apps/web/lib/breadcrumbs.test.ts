import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBreadcrumbTrail } from "./breadcrumbs";

describe("buildBreadcrumbTrail", () => {
  it("is one unlinked crumb on a section page", () => {
    assert.deepEqual(buildBreadcrumbTrail("/agents"), [{ kind: "static", label: "Agents" }]);
  });

  it("links the section above a record, and leaves the record to be resolved", () => {
    assert.deepEqual(buildBreadcrumbTrail("/agents/5b7c"), [
      { kind: "static", label: "Agents", href: "/agents" },
      { kind: "record", record: "agent", id: "5b7c", fallback: "Agent" },
    ]);
  });

  it("treats campaigns/new as a page, not a record id", () => {
    assert.deepEqual(buildBreadcrumbTrail("/campaigns/new"), [
      { kind: "static", label: "Outbound campaigns", href: "/campaigns" },
      { kind: "static", label: "New campaign" },
    ]);
  });

  it("treats agents/new as a page, not an agent to look up", () => {
    assert.deepEqual(buildBreadcrumbTrail("/agents/new"), [
      { kind: "static", label: "Agents", href: "/agents" },
      { kind: "static", label: "New agent" },
    ]);
  });

  it("covers Connections as a top-level page", () => {
    assert.deepEqual(buildBreadcrumbTrail("/connections"), [
      { kind: "static", label: "Connections" },
    ]);
  });

  it("shows only Workspace under settings", () => {
    assert.deepEqual(buildBreadcrumbTrail("/settings/workspace"), [
      { kind: "static", label: "Workspace" },
    ]);
  });

  it("names the Add a tool page, and passes through it to a new custom tool", () => {
    assert.deepEqual(buildBreadcrumbTrail("/tools/new"), [
      { kind: "static", label: "Tools and apps", href: "/tools" },
      { kind: "static", label: "Add a tool" },
    ]);
    assert.deepEqual(buildBreadcrumbTrail("/tools/custom/new"), [
      { kind: "static", label: "Tools and apps", href: "/tools" },
      { kind: "static", label: "Add a tool", href: "/tools/new" },
      { kind: "static", label: "New custom tool" },
    ]);
  });

  it("shows only Usage under the usage page, and nothing for the old costs address", () => {
    assert.deepEqual(buildBreadcrumbTrail("/settings/usage"), [{ kind: "static", label: "Usage" }]);
    assert.deepEqual(buildBreadcrumbTrail("/settings/costs"), []);
  });

  it("shows only New workspace when creating another", () => {
    assert.deepEqual(buildBreadcrumbTrail("/workspaces/new"), [
      { kind: "static", label: "New workspace" },
    ]);
  });

  it("returns nothing for a path it does not own", () => {
    assert.deepEqual(buildBreadcrumbTrail("/"), []);
    assert.deepEqual(buildBreadcrumbTrail("/nowhere/at/all"), []);
  });
});
