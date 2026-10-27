import assert from "node:assert/strict";
import { test } from "node:test";
import { SpeechConfig } from "microsoft-cognitiveservices-speech-sdk";
import { azureCredentials, azureError, azureLocale, azureSpeechSdk } from "./azure-speech";

const credentials = { apiKey: "azure-key", region: "westeurope" };

test("azureLocale keeps a tag's region and gives a bare language its default locale", () => {
  const bare = {
    en: "en-US",
    hi: "hi-IN",
    bn: "bn-IN",
    gu: "gu-IN",
    kn: "kn-IN",
    ml: "ml-IN",
    mr: "mr-IN",
    or: "or-IN",
    pa: "pa-IN",
    ta: "ta-IN",
    te: "te-IN",
    es: "es-ES",
    fr: "fr-FR",
    de: "de-DE",
    pt: "pt-BR",
    it: "it-IT",
    ja: "ja-JP",
    ko: "ko-KR",
    zh: "zh-CN",
    ar: "ar-SA",
  };
  for (const [tag, locale] of Object.entries(bare)) assert.equal(azureLocale(tag), locale, tag);

  assert.equal(azureLocale("en-IN"), "en-IN");
  assert.equal(azureLocale("hi-in"), "hi-IN");
  assert.equal(azureLocale("zh-Hant-TW"), "zh-TW", "a script subtag is skipped");
  assert.equal(azureLocale("zh-Hans"), "zh-CN");
  assert.equal(azureLocale("es-419"), "es-ES", "a numeric region has no Azure locale");
  assert.equal(azureLocale("xx"), undefined);
});

test("the real SDK loads and builds a config, a recognizer and a synthesizer offline", () => {
  const config = SpeechConfig.fromSubscription(credentials.apiKey, credentials.region);
  assert.equal(config.region, "westeurope");

  const recognizer = azureSpeechSdk.createRecognizer({
    credentials,
    sampleRate: 16_000,
    language: { kind: "detect", candidates: ["en-IN", "hi-IN"] },
    segmentationSilenceMs: 300,
    phrases: ["Bulbula"],
    onEvent: () => {},
  });
  recognizer.write(new Uint8Array(640));
  recognizer.close();

  const synthesizer = azureSpeechSdk.createSynthesizer({
    credentials,
    format: "Raw8Khz8BitMonoMULaw",
  });
  synthesizer.close();
});

test("a closed synthesizer reports its speech as closed rather than hanging", async () => {
  const synthesizer = azureSpeechSdk.createSynthesizer({
    credentials,
    format: "Raw16Khz16BitMonoPcm",
  });
  synthesizer.close();
  assert.deepEqual(await synthesizer.speak("<speak/>", () => {}), { kind: "closed" });
});

test("the region is trimmed, and anything but a region name is refused", () => {
  const trimmed = azureCredentials({ apiKey: "k", region: " centralindia " });
  assert.equal(trimmed.ok ? trimmed.value.region : undefined, "centralindia");
  const injected = azureCredentials({ apiKey: "k", region: "x.evil.example#" });
  assert.equal(injected.ok ? undefined : injected.error.code, "credential_missing");
});

test("a rejected key says to reconnect, without Azure's details", () => {
  const error = azureError("credentials", "WebSocket upgrade failed with key abc");
  assert.equal(error.code, "credential_missing");
  assert.equal(error.retryable, false);
  assert.doesNotMatch(error.message, /abc/);
  assert.equal(azureError("rate_limited", "").code, "rate_limited");
});
