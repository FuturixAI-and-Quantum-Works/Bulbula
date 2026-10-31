/**
 * A provider adapter's message with the provider's registry name in place of its id.
 *
 * The adapters write `twilio rejected the credentials.` and `Could not reach twilio.`
 * because they only know the id, and that reads as a typo at the start of a sentence. A
 * page that knows the provider by name puts the name back. Only the two places the
 * adapters put the id are rewritten, so a response body that happens to contain the id
 * is left alone.
 */
export function withProviderName(message: string, providerId: string, name: string): string {
  if (message.startsWith(`${providerId} `)) return `${name}${message.slice(providerId.length)}`;
  return message.replace(`Could not reach ${providerId}.`, `Could not reach ${name}.`);
}
