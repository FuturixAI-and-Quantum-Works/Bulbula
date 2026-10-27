import { BlockList, isIP } from "node:net";

/**
 * The address ranges a tenant-supplied URL must not reach.
 *
 * Every range here is either this host (loopback, unspecified), a network Bulbula sits on
 * rather than the public internet (private, carrier-grade NAT, link-local, unique-local),
 * or one that is never a real destination (documentation, benchmarking, multicast,
 * reserved). Link-local matters most: `169.254.169.254` is the cloud metadata service,
 * which hands out the instance's credentials to anything that asks.
 */
const blockList = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  // Covers the limited broadcast address 255.255.255.255 too.
  ["240.0.0.0", 4],
] as const) {
  blockList.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  // Unspecified, loopback `::1`, and the deprecated IPv4-compatible form.
  ["::", 96],
  ["100::", 64],
  // Teredo, which tunnels to an IPv4 address this check cannot see.
  ["2001::", 32],
  ["2001:db8::", 32],
  // 6to4, which likewise embeds an IPv4 address.
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b:1::", 48],
] as const) {
  blockList.addSubnet(network, prefix, "ipv6");
}

/**
 * An IPv4-mapped (`::ffff:a.b.c.d`) or NAT64 (`64:ff9b::a.b.c.d`) address, after WHATWG
 * normalisation has rewritten the embedded IPv4 address as two hextets.
 */
const embeddedIpv4 = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

/**
 * Whether an IP address is one Bulbula must not connect to on a tenant's behalf: loopback,
 * private, link-local (which includes cloud metadata at 169.254.169.254), unique-local,
 * carrier-grade NAT, multicast, documentation and reserved ranges.
 *
 * An address that does not parse counts as blocked, so a bug upstream fails closed.
 */
export function isBlockedAddress(address: string): boolean {
  // A zone id names an interface, not part of the address, and `BlockList` rejects it.
  const zoneStart = address.indexOf("%");
  const bare = zoneStart === -1 ? address : address.slice(0, zoneStart);

  const version = isIP(bare);
  if (version === 0) return true;
  if (version === 4) return blockList.check(bare, "ipv4");

  // IPv6 has many spellings of one address (`::ffff:127.0.0.1`, `::ffff:7f00:1`, upper
  // case, uncompressed zeros). The URL parser rewrites each to one canonical compressed
  // form, so the embedded-IPv4 pattern below needs to match only that form.
  let normalised: string;
  try {
    normalised = new URL(`http://[${bare}]`).hostname.slice(1, -1);
  } catch {
    // `isIP` accepted it but the URL parser did not, which should not happen. Refusing is
    // the safe reading of a disagreement between two parsers.
    return true;
  }

  // A NAT64 address reaches the IPv4 address it embeds, so it is judged by that address
  // rather than blocked outright, which would break IPv6-only hosts that reach the IPv4
  // internet through NAT64. An IPv4-mapped address is the same IPv4 address in an IPv6
  // socket, so it gets the same treatment.
  const embedded = embeddedIpv4.exec(normalised);
  if (embedded !== null) {
    const high = Number.parseInt(embedded[1] ?? "", 16);
    const low = Number.parseInt(embedded[2] ?? "", 16);
    const ipv4 = [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
    return blockList.check(ipv4, "ipv4");
  }

  return blockList.check(normalised, "ipv6");
}
