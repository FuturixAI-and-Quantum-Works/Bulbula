import { webServerFrameSchema, type WebServerFrame } from "@voxai/core";

/**
 * Reads one text frame from the engine's media socket.
 *
 * Returns undefined for anything that is not JSON or not a frame in the contract, so a
 * stray message from a newer engine is dropped instead of breaking the call.
 */
export function parseServerFrame(text: string): WebServerFrame | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = webServerFrameSchema.safeParse(json);
  return parsed.success ? parsed.data : undefined;
}
