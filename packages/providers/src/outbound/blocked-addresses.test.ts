import assert from "node:assert/strict";
import { test } from "node:test";
import { isBlockedAddress } from "./blocked-addresses";

const blocked = [
  // IPv4 loopback, private, link-local (cloud metadata), CGNAT, unspecified, multicast,
  // broadcast and benchmarking.
  "127.0.0.1",
  "127.255.255.254",
  "10.1.2.3",
  "172.16.0.1",
  "172.31.255.255",
  "192.168.1.1",
  "169.254.169.254",
  "100.64.0.1",
  "0.0.0.0",
  "224.0.0.1",
  "255.255.255.255",
  "198.18.0.1",
  // IPv6 loopback, unspecified, link-local (with and without a zone), unique-local,
  // multicast and documentation.
  "::1",
  "::",
  "fe80::1",
  "fe80::1%eth0",
  "fc00::1",
  "fd12:3456::1",
  "ff02::1",
  "2001:db8::1",
  // IPv4-mapped and NAT64 forms of blocked IPv4 addresses, dotted and hex.
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:169.254.169.254",
  "::ffff:a00:1",
  "64:ff9b::a9fe:a9fe",
  "64:ff9b::127.0.0.1",
  // Not an address at all: fails closed.
  "not-an-ip",
  "",
  "999.1.1.1",
];

const allowed = [
  "8.8.8.8",
  "1.1.1.1",
  // Just outside 172.16.0.0/12, 100.64.0.0/10 and 169.254.0.0/16.
  "172.32.0.1",
  "172.15.255.255",
  "100.128.0.1",
  "169.255.0.1",
  "2606:4700:4700::1111",
  "2001:4860:4860::8888",
  "::ffff:8.8.8.8",
  "64:ff9b::808:808",
];

test("private, internal and unparseable addresses are blocked; public ones are not", () => {
  for (const address of blocked) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
  for (const address of allowed) {
    assert.equal(isBlockedAddress(address), false, `${address} should be allowed`);
  }
});
