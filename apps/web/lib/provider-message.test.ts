import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withProviderName } from "./provider-message";

describe("withProviderName", () => {
  it("names the provider where a sentence starts with its id", () => {
    assert.equal(
      withProviderName(
        "twilio rejected the credentials. Reconnect the provider in Connections.",
        "twilio",
        "Twilio",
      ),
      "Twilio rejected the credentials. Reconnect the provider in Connections.",
    );
    assert.equal(
      withProviderName("exotel did not respond within 6000ms.", "exotel", "Exotel"),
      "Exotel did not respond within 6000ms.",
    );
  });

  it("names the provider in the unreachable message", () => {
    assert.equal(
      withProviderName(
        "Could not reach twilio. Check the service's status page.",
        "twilio",
        "Twilio",
      ),
      "Could not reach Twilio. Check the service's status page.",
    );
  });

  it("leaves a provider's own response text alone", () => {
    const message = "plivo returned 400: invalid number for plivo";
    assert.equal(
      withProviderName(message, "plivo", "Plivo"),
      "Plivo returned 400: invalid number for plivo",
    );
    assert.equal(
      withProviderName("The carrier said twilio is down.", "twilio", "Twilio"),
      "The carrier said twilio is down.",
    );
  });

  it("does not match a longer id that starts the same way", () => {
    assert.equal(
      withProviderName("vonage-sms rejected the credentials.", "vonage", "Vonage"),
      "vonage-sms rejected the credentials.",
    );
  });
});
