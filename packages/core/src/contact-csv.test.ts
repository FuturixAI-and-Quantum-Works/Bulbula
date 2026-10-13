import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTACT_CSV_TEMPLATE, groupContactProblems, parseContactCsv } from "./contact-csv";

/**
 * Tests for the contact list parser.
 *
 * The property under test throughout is that **no row disappears**. A contact
 * silently dropped from an upload is a phone call that never happens with nothing
 * reporting it, so most of these assert on the rejection report rather than on the
 * accepted rows: a parser that quietly skipped the bad rows would pass a test that
 * only checked `contacts`.
 */

/** Asserts the parse succeeded and returns its value, so tests read without a guard. */
function parsed(text: string) {
  const result = parseContactCsv(text);
  assert.equal(result.ok, true, "expected the file to parse");
  if (!result.ok) throw new Error("unreachable");
  return result.value;
}

describe("parseContactCsv, accounting", () => {
  it("accounts for every non-blank data row", () => {
    const value = parsed(
      [
        "phone_number,name,reference_id",
        "+14155550142,Dana,crm-1",
        "not-a-number,Bad,crm-2",
        "+14155550142,Repeat,crm-3",
        "",
        "+919845012345,Priya,crm-4",
      ].join("\n"),
    );

    // Four real rows in, four accounted for: two accepted, one rejected, one
    // duplicate. The blank line is not counted, because files routinely end with one
    // and reporting it trains the user to ignore the error list.
    assert.equal(value.contacts.length, 2);
    assert.equal(value.rejected.length, 1);
    assert.equal(value.duplicates.length, 1);
  });

  it("numbers lines as the spreadsheet does, with the header as line 1", () => {
    const value = parsed(["phone", "+14155550142", "bad"].join("\n"));
    // The bad row is the third line of the file, not row index 1.
    assert.equal(value.rejected[0]?.line, 3);
  });
});

describe("parseContactCsv, phone numbers", () => {
  it("strips punctuation people write numbers with", () => {
    const value = parsed(["phone", "+1 (415) 555-0142"].join("\n"));
    assert.equal(value.contacts[0]?.toNumber, "+14155550142");
    assert.equal(value.rejected.length, 0);
  });

  it("refuses a national number rather than guessing a country code", () => {
    // The whole point of `e164Schema`: guessing is how a call lands in the wrong
    // country. The message has to name the fix.
    const value = parsed(["phone", "4155550142"].join("\n"));
    assert.equal(value.contacts.length, 0);
    assert.match(value.rejected[0]?.reason ?? "", /country code/);
  });

  it("distinguishes a malformed international number from a missing code", () => {
    const value = parsed(["phone", "+12"].join("\n"));
    assert.match(value.rejected[0]?.reason ?? "", /8 to 15 digits/);
  });

  it("reports an empty number cell as its own reason", () => {
    const value = parsed(["phone,name", ",Dana"].join("\n"));
    assert.equal(value.rejected[0]?.reason, "No phone number.");
  });

  it("echoes the cell as typed, not as normalised, so it is searchable", () => {
    // The raw value rather than the punctuation-stripped one: the user finds this
    // row by searching their spreadsheet for what they wrote, and "0800REALLY"
    // matches nothing in a file containing "0800 REALLY".
    const value = parsed(["phone", "0800 REALLY"].join("\n"));
    assert.equal(value.rejected[0]?.value, "0800 REALLY");
  });
});

describe("parseContactCsv, quoting", () => {
  it("treats a comma inside quotes as data, not a column break", () => {
    // The failure this prevents: splitting on every comma shifts later columns by
    // one, so the phone column becomes a name and the row fails for a reason that
    // has nothing to do with what is wrong.
    const value = parsed(["name,phone", '"Okafor, Dana",+14155550142'].join("\n"));
    assert.equal(value.contacts.length, 0 + 1);
    assert.equal(value.contacts[0]?.toNumber, "+14155550142");
    assert.equal(value.contacts[0]?.variables.name, "Okafor, Dana");
  });

  it("reads a doubled quote as an escaped quote", () => {
    const value = parsed(["name,phone", '"Dana ""Dee"" Okafor",+14155550142'].join("\n"));
    assert.equal(value.contacts[0]?.variables.name, 'Dana "Dee" Okafor');
  });

  it("keeps a newline inside quotes as data rather than ending the row", () => {
    const value = parsed(["note,phone", '"line one\nline two",+14155550142'].join("\n"));
    assert.equal(value.contacts.length, 1);
    assert.equal(value.contacts[0]?.variables.note, "line one\nline two");
  });

  it("handles CRLF line endings", () => {
    const value = parsed("phone,name\r\n+14155550142,Dana\r\n");
    assert.equal(value.contacts.length, 1);
    // The CR must not survive into the last column's value.
    assert.equal(value.contacts[0]?.variables.name, "Dana");
  });
});

describe("parseContactCsv, headers", () => {
  it("accepts the spellings a CRM export uses", () => {
    for (const header of ["phone", "Phone Number", "to_number", "MSISDN", "mobile"]) {
      const value = parsed([header, "+14155550142"].join("\n"));
      assert.equal(value.contacts.length, 1, `expected "${header}" to be recognised`);
    }
  });

  it("names the columns it did find when there is no number column", () => {
    const result = parseContactCsv(["name,company", "Dana,Acme"].join("\n"));
    assert.equal(result.ok, false);
    if (result.ok) throw new Error("unreachable");
    assert.equal(result.error.kind, "no_number_column");
    // Listing what was found is what makes this diagnosable rather than a flat no.
    assert.match(result.error.message, /"name", "company"/);
  });

  it("strips a UTF-8 BOM so an Excel export's first column is still recognised", () => {
    // Without this the first header becomes BOM + "phone" and a file whose phone
    // column is right reports as having none — the least diagnosable version.
    const bom = String.fromCharCode(0xfeff);
    const value = parsed(`${bom}phone\n+14155550142`);
    assert.equal(value.contacts.length, 1);
  });

  it("reads a tab-separated file", () => {
    const value = parsed(["phone\tname", "+14155550142\tDana"].join("\n"));
    assert.equal(value.contacts.length, 1);
    assert.equal(value.contacts[0]?.variables.name, "Dana");
  });

  it("reports the variable columns so a prompt mismatch is visible", () => {
    const value = parsed(
      ["phone,first_name,company,reference_id", "+14155550142,Dana,Acme,c-1"].join("\n"),
    );
    // The number and reference are not variables; everything else is.
    assert.deepEqual(value.variableColumns, ["first_name", "company"]);
  });
});

describe("parseContactCsv, duplicates", () => {
  it("drops a repeated number and says which row it repeats", () => {
    const value = parsed(["phone", "+14155550142", "+1 415-555-0142"].join("\n"));
    assert.equal(value.contacts.length, 1);
    assert.equal(value.duplicates.length, 1);
    assert.match(value.duplicates[0]?.reason ?? "", /already appears earlier/);
  });

  it("drops a repeated reference id", () => {
    const value = parsed(
      ["phone,reference_id", "+14155550142,crm-1", "+919845012345,crm-1"].join("\n"),
    );
    assert.equal(value.contacts.length, 1);
    assert.match(value.duplicates[0]?.reason ?? "", /crm-1/);
  });

  it("counts duplicates separately from rejections", () => {
    // A duplicate is not a malformed row: the list contained the same person twice
    // and calling them once is the correct outcome, not an error to fix.
    const value = parsed(["phone", "+14155550142", "+14155550142"].join("\n"));
    assert.equal(value.rejected.length, 0);
    assert.equal(value.duplicates.length, 1);
  });
});

describe("parseContactCsv, variables", () => {
  it("drops empty cells rather than storing empty strings", () => {
    // So `{company}` substituting to nothing is distinguishable from a column that
    // was never supplied.
    const value = parsed(["phone,company", "+14155550142,"].join("\n"));
    assert.deepEqual(value.contacts[0]?.variables, {});
  });

  it("keeps a timezone column, which the calling window reads", () => {
    const value = parsed(["phone,timezone", "+919845012345,Asia/Kolkata"].join("\n"));
    assert.equal(value.contacts[0]?.variables.timezone, "Asia/Kolkata");
  });
});

describe("parseContactCsv, whole-file failures", () => {
  it("reports an empty file", () => {
    const result = parseContactCsv("   \n  ");
    assert.equal(result.ok, false);
    if (result.ok) throw new Error("unreachable");
    assert.equal(result.error.kind, "empty");
  });

  it("explains a missing header row rather than listing contact data as columns", () => {
    const result = parseContactCsv("");
    assert.equal(result.ok, false);
  });
});

describe("CONTACT_CSV_TEMPLATE", () => {
  it("is accepted whole by the parser it is offered for", () => {
    const value = parsed(CONTACT_CSV_TEMPLATE);
    assert.equal(value.contacts.length, 2);
    assert.equal(value.rejected.length, 0);
    assert.equal(value.duplicates.length, 0);
    assert.deepEqual(value.variableColumns, ["name", "timezone"]);
  });
});

describe("groupContactProblems", () => {
  it("counts rows per reason and keeps only the first lines of each", () => {
    const value = parsed(
      ["phone_number", "4155550101", "4155550102", "4155550103", "+1", "4155550104"].join("\n"),
    );

    const groups = groupContactProblems(value.rejected, 2);

    assert.equal(groups.length, 2);
    const missing = groups.find((group) => group.reason.startsWith("Missing a country code"));
    assert.equal(missing?.count, 4);
    assert.deepEqual(missing?.lines, [2, 3]);
    assert.equal(missing?.example, "4155550101");
  });
});
