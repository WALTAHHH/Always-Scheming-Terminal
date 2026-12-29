import { lookup as dnsLookup } from "dns";
import http from "http";
import https from "https";
import { BlockList, isIP, type LookupFunction } from "net";
import { brotliDecompressSync, constants, gunzipSync, inflateSync } from "zlib";

/**
 * Reads one public web page for an admin-given link. The link is typed by a
 * person and can redirect anywhere, so every hop must be http(s) on its usual
 * port and must resolve to a public address. The check runs inside the
 * connection's own DNS lookup, so the address checked is the one connected to.
 */

const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;
/** A page's details are in its head; the rest is not read. */
const MAX_BYTES = 1_500_000;

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const reservedV6 = new BlockList();
// Teredo and 6to4 wrap an IPv4 address; 2001:db8 is for documentation.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) {
  reservedV6.addSubnet(net, bits, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return publicV6.check(address, "ipv6") && !reservedV6.check(address, "ipv6");
  return false;
}

export class PageError extends Error {}

/** The reason an address may not be read, or null. */
export function refusal(url: URL): string | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") return "not a web link";
  if (url.port) return "unusual port";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) return "not a public address";
  return null;
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new PageError("not a public address"), "", 0);
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

interface Answer {
  status: number;
  location?: string;
  contentType: string;
  body: Buffer;
}

function decompress(body: Buffer, encoding: string): Buffer {
  // The read stops at MAX_BYTES, so the stream may be cut: flush what is there.
  const sync = { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: MAX_BYTES * 10 };
  if (encoding === "gzip" || encoding === "x-gzip") return gunzipSync(body, sync);
  if (encoding === "deflate") return inflateSync(body, sync);
  if (encoding === "br") {
    return brotliDecompressSync(body, { finishFlush: constants.BROTLI_OPERATION_FLUSH, maxOutputLength: MAX_BYTES * 10 });
  }
  return body;
}

function getOnce(url: URL, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const req = client.get(
      url,
      {
        lookup: publicLookup,
        signal,
        headers: {
          "User-Agent": "AlwaysSchemingTerminal/1.0",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          try {
            resolve({
              status: res.statusCode ?? 0,
              location: res.headers.location,
              contentType: String(res.headers["content-type"] ?? ""),
              body: decompress(Buffer.concat(chunks), String(res.headers["content-encoding"] ?? "").toLowerCase()),
            });
          } catch (err) {
            reject(err);
          }
        };
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= MAX_BYTES) {
            finish();
            res.destroy();
          }
        });
        res.on("end", finish);
        res.on("error", reject);
      }
    );
    req.on("error", reject);
  });
}

function decode(body: Buffer, contentType: string): string {
  const named =
    contentType.match(/charset=["']?([\w-]+)/i)?.[1] ??
    body.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(named ?? "utf-8").decode(body);
  } catch {
    return body.toString("utf-8");
  }
}

/** The page's HTML and its address after redirects. Throws PageError with a short reason. */
export async function fetchPage(
  link: string,
  get: (url: URL, signal: AbortSignal) => Promise<Answer> = getOnce
): Promise<{ html: string; url: string }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const reason = refusal(url);
    if (reason) throw new PageError(reason);
    let answer: Answer;
    try {
      answer = await get(url, signal);
    } catch (err) {
      if (err instanceof PageError) throw err;
      if (signal.aborted) throw new PageError("it took too long to answer");
      throw new PageError("it could not be reached");
    }
    if (answer.status >= 300 && answer.status < 400 && answer.location) {
      try {
        url = new URL(answer.location, url);
      } catch {
        throw new PageError("it redirects to a broken link");
      }
      continue;
    }
    if (answer.status !== 200) throw new PageError(`it answered with error ${answer.status}`);
    if (answer.contentType && !/html|xml/i.test(answer.contentType)) throw new PageError("it is not a web page");
    return { html: decode(answer.body, answer.contentType), url: url.toString() };
  }
  throw new PageError("it redirects too many times");
}
