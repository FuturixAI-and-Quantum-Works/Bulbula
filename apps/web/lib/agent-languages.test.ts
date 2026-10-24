import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultAgentConfig } from "@voxai/core";
import {
  AGENT_LANGUAGES,
  isListedLanguage,
  languageLabel,
  withAgentLanguage,
} from "./agent-languages";

describe("withAgentLanguage", () => {
  it("sets what the agent speaks and what the transcriber listens for together", () => {
    const config = withAgentLanguage(
      {
        ...defaultAgentConfig,
        primaryLanguage: "en-US",
        transcriber: { ...defaultAgentConfig.transcriber, language: "en-IN" },
      },
      "hi-IN",
    );
    assert.equal(config.primaryLanguage, "hi-IN");
    assert.equal(config.transcriber.language, "hi-IN");
  });

  it("leaves the other languages a caller may switch to as they were", () => {
    const config = withAgentLanguage(
      {
        ...defaultAgentConfig,
        additionalLanguages: ["en-IN"],
        transcriber: { ...defaultAgentConfig.transcriber, languageHints: ["en-IN"] },
      },
      "hi-IN",
    );
    assert.deepEqual(config.additionalLanguages, ["en-IN"]);
    assert.deepEqual(config.transcriber.languageHints, ["en-IN"]);
  });
});

describe("the language list", () => {
  it("names a listed tag, and shows any other tag as it is", () => {
    assert.equal(languageLabel("hi-IN"), "Hindi");
    assert.equal(languageLabel("sw-KE"), "sw-KE");
    assert.equal(isListedLanguage("ta-IN"), true);
    assert.equal(isListedLanguage("sw-KE"), false);
  });

  it("offers only tags the agent's settings accept, once each", () => {
    const tags = AGENT_LANGUAGES.map((language) => language.tag);
    assert.equal(new Set(tags).size, tags.length);
    for (const tag of tags) assert.match(tag, /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
  });
});
