/**
 * Every engine URL a carrier is handed, built and matched in one place.
 *
 * The web app registers the inbound webhook when it configures a number, the engine builds
 * the status callback and media stream URLs when it places a call, and the engine's router
 * matches all three. When builder and router each spelled the path out, the web app
 * registered `/telephony/inbound` while the engine routed `/webhook/:provider/incoming`,
 * and every inbound call to a number configured that way reached nobody.
 */

export type TelephonyWebhookKind = "incoming" | "status";

export type TelephonyWebhookRoute = {
  readonly provider: string;
  readonly kind: TelephonyWebhookKind;
};

/**
 * Normalises a configured engine address into an origin with a scheme and no trailing slash.
 *
 * Render's `fromService.property: host` yields a bare hostname (`voxai-engine.onrender.com`),
 * so a URL built from it straight has no scheme, which `new URL()` rejects and a carrier
 * silently refuses to dial. A full URL is accepted too, so a developer can point at a tunnel.
 */
export function engineOrigin(value: string): string {
  const withScheme = /^https?:\/\//.test(value) ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, "");
}

export function telephonyWebhookUrl(
  origin: string,
  provider: string,
  kind: TelephonyWebhookKind,
): string {
  return `${engineOrigin(origin)}/webhook/${encodeURIComponent(provider)}/${kind}`;
}

const webhookPathPattern = /^\/webhook\/([A-Za-z0-9_-]+)\/(incoming|status)$/;

export function matchTelephonyWebhookPath(path: string): TelephonyWebhookRoute | null {
  const match = webhookPathPattern.exec(path);
  const provider = match?.[1];
  const kind = match?.[2];
  if (provider === undefined || (kind !== "incoming" && kind !== "status")) return null;
  return { provider, kind };
}

/** The path a carrier fetches transfer instructions from, for carriers that redirect by URL. */
export function xmlTransferPath(provider: string): string {
  return `/telephony/${encodeURIComponent(provider)}/transfer`;
}

export const plivoTransferPath = xmlTransferPath("plivo");

export function xmlTransferUrl(
  origin: string,
  provider: string,
  to: string,
  mode: "warm" | "cold",
): string {
  const query = new URLSearchParams({ to, mode });
  return `${engineOrigin(origin)}${xmlTransferPath(provider)}?${query.toString()}`;
}

export function plivoTransferUrl(origin: string, to: string, mode: "warm" | "cold"): string {
  return xmlTransferUrl(origin, "plivo", to, mode);
}

const transferPathPattern = /^\/telephony\/([A-Za-z0-9_-]+)\/transfer$/;

/** The carrier a transfer path names, or null when the path is not one. */
export function matchXmlTransferPath(path: string): string | null {
  return transferPathPattern.exec(path)?.[1] ?? null;
}

/**
 * Where a carrier that asks for instructions when an outbound call is answered fetches
 * them: Plivo and Vobiz take a URL that must return XML, and cannot be handed the media
 * socket's address directly. The call's media token rides in the path, as on the socket,
 * so only the carrier we dialled through can learn the socket's URL from it.
 */
export function outboundAnswerUrl(
  origin: string,
  provider: string,
  callId: string,
  token: string,
): string {
  return `${engineOrigin(origin)}/telephony/${encodeURIComponent(provider)}/answer/${encodeURIComponent(callId)}/${encodeURIComponent(token)}`;
}

export type OutboundAnswerRoute = {
  readonly provider: string;
  readonly callId: string;
  readonly token: string;
};

const answerPathPattern =
  /^\/telephony\/([A-Za-z0-9_-]+)\/answer\/([A-Za-z0-9-]+)\/([A-Za-z0-9._~-]+)$/;

export function matchOutboundAnswerPath(path: string): OutboundAnswerRoute | null {
  const match = answerPathPattern.exec(path);
  const [, provider, callId, token] = match ?? [];
  if (provider === undefined || callId === undefined || token === undefined) return null;
  return { provider, callId, token };
}

/**
 * The media socket URL for one call, with its token as the last path segment.
 *
 * Not in the query string: Twilio's `<Stream>` drops a stream URL's query string before it
 * connects, and Exotel reads it as the call's custom parameters, so a token there never
 * reaches the engine and the upgrade is refused.
 *
 * The scheme follows the origin's: `https` becomes `wss`, and a local `http` engine gets
 * `ws`, since `wss` against a plain HTTP server fails the TLS handshake.
 */
export function mediaStreamUrl(origin: string, callId: string, token: string): string {
  const socketOrigin = engineOrigin(origin).replace(/^http/, "ws");
  return `${socketOrigin}/media/${encodeURIComponent(callId)}/${encodeURIComponent(token)}`;
}

export type MediaStreamRoute = {
  readonly callId: string;
  /**
   * The token from the last path segment (`/media/<call id>/<token>`), where
   * `mediaStreamUrl` puts it. Null when the path has no such segment and the token is in the
   * query, the form a socket opened before that change still uses.
   */
  readonly pathToken: string | null;
};

const mediaPathPattern = /^\/media\/([A-Za-z0-9-]+)(?:\/([A-Za-z0-9._~-]+))?$/;

/** The call a media socket path names, or null when the path is not a media socket. */
export function matchMediaStreamPath(path: string): MediaStreamRoute | null {
  const match = mediaPathPattern.exec(path);
  const callId = match?.[1];
  if (callId === undefined) return null;
  return { callId, pathToken: match?.[2] ?? null };
}
