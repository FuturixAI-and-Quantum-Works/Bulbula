import { NextResponse } from "next/server";
import { clientMetadataDocument } from "../../../../../lib/mcp-oauth";

/**
 * Bulbula's OAuth client ID metadata document.
 *
 * A server that supports these documents takes this URL as Bulbula's client ID and fetches
 * it to learn the app's name and the redirect URLs it may send people back to, so no
 * registration is needed. Public by design: it describes the app and holds no secret.
 * Not served when the app is not on HTTPS, where no server would accept it.
 */
export function GET(): Response {
  const document = clientMetadataDocument();
  if (document === null) return new Response("Not found", { status: 404 });
  return NextResponse.json(document, {
    headers: { "cache-control": "public, max-age=3600" },
  });
}
