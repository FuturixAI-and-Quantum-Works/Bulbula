import assert from "node:assert/strict";
import { test } from "node:test";
import { takeSpeakable, toSpokenText } from "./speech-text.js";

// ------------------------------------------------------------------ takeSpeakable

test("a finished sentence is ready before the buffer fills", () => {
  assert.deepEqual(takeSpeakable("Ji, bilkul. Main", 220), {
    speak: "Ji, bilkul.",
    rest: " Main",
  });
});

test("a sentence mark with nothing after it yet is held, since more may follow", () => {
  // "3.5" and "futurixai.com" both contain a mark that is not a sentence end.
  assert.deepEqual(takeSpeakable("It costs 3.", 220), { speak: "", rest: "It costs 3." });
  assert.deepEqual(takeSpeakable("Write to connect@futurixai.", 220), {
    speak: "",
    rest: "Write to connect@futurixai.",
  });
});

test("the Devanagari danda and question marks end a sentence", () => {
  assert.equal(takeSpeakable("हाँ, बिल्कुल। आप", 220).speak, "हाँ, बिल्कुल।");
  assert.equal(takeSpeakable("Kya aap free hain? Main", 220).speak, "Kya aap free hain?");
});

test("everything up to the last sentence end goes at once", () => {
  assert.deepEqual(takeSpeakable("One. Two! Three", 220), { speak: "One. Two!", rest: " Three" });
});

test("a numbered list's marker is not a sentence on its own", () => {
  assert.equal(takeSpeakable("1. ZeroDesk", 220).speak, "");
});

test("a newline ends a piece", () => {
  assert.equal(takeSpeakable("Humare products:\n- Zero", 220).speak, "Humare products:\n");
});

test("a sentence that never ends is cut at a space once it reaches the cap", () => {
  assert.deepEqual(takeSpeakable("aaa bbb ccc", 8), { speak: "aaa bbb ", rest: "ccc" });
  assert.deepEqual(takeSpeakable("aaa bbb", 20), { speak: "", rest: "aaa bbb" });
});

// -------------------------------------------------------------------- toSpokenText

test("emphasis, headings, bullets, links, code and emoji are not read out", () => {
  assert.equal(toSpokenText("**ZeroDesk** — *Enterprise*"), "ZeroDesk — Enterprise");
  assert.equal(toSpokenText("## Products\n- ZeroDesk\n* UniCRM"), "Products ZeroDesk UniCRM");
  assert.equal(toSpokenText("See [our site](https://futurixai.com)."), "See our site.");
  assert.equal(toSpokenText("Run `setup` 📧 now ✅"), "Run setup now ");
});

test("the engine's interruption marker is never spoken, if the model copies it", () => {
  assert.equal(toSpokenText("नमस्ते, मैं [interrupted]"), "नमस्ते, मैं ");
});

test("an email address keeps its underscores and dots", () => {
  assert.equal(toSpokenText("Mail first_last@futurixai.com"), "Mail first_last@futurixai.com");
});

test("a numbered list keeps its numbers, which are spoken", () => {
  assert.equal(toSpokenText("1. ZeroDesk\n2. UniCRM"), "1. ZeroDesk 2. UniCRM");
});
