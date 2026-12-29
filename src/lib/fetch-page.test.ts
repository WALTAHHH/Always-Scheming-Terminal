import { describe, expect, it, vi } from "vitest";
import { fetchPage, isPublicAddress, refusal } from "./fetch-page";

const answer = (over = {}) => ({ status: 200, contentType: "text/html", body: Buffer.from("<p>hi</p>"), ...over });

describe("addresses AST will not read", () => {
  it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::", "nope"])(
    "%s",
    (ip) => expect(isPublicAddress(ip)).toBe(false)
  );
  it.each(["8.8.8.8", "172.32.0.1", "2606:4700::1111"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));

  it("checks the scheme, port and number spellings of an address", () => {
    for (const bad of ["ftp://e.com/", "https://e.com:8443/", "http://2130706433/", "http://0x7f.1/", "http://[::1]/"]) {
      expect(refusal(new URL(bad)), bad).not.toBeNull();
    }
    expect(refusal(new URL("https://e.com/a"))).toBeNull();
  });

  it("refuses a name that resolves to this machine, in the connection's own lookup", async () => {
    await expect(fetchPage("http://localhost/")).rejects.toThrow("not a public address");
  });
});

describe("fetchPage", () => {
  it("follows redirects and gives the final address", async () => {
    const get = vi.fn().mockResolvedValueOnce(answer({ status: 301, location: "/b" })).mockResolvedValueOnce(answer());
    expect(await fetchPage("https://e.com/a", get)).toEqual({ html: "<p>hi</p>", url: "https://e.com/b" });
  });

  it("checks every redirect before following it", async () => {
    const get = vi.fn().mockResolvedValue(answer({ status: 302, location: "http://169.254.169.254/latest" }));
    await expect(fetchPage("https://e.com/a", get)).rejects.toThrow("not a public address");
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("gives up on a redirect loop, an error answer and a file", async () => {
    await expect(fetchPage("https://e.com/a", async () => answer({ status: 302, location: "/a" }))).rejects.toThrow("too many times");
    await expect(fetchPage("https://e.com/a", async () => answer({ status: 403 }))).rejects.toThrow("error 403");
    await expect(fetchPage("https://e.com/a", async () => answer({ contentType: "application/pdf" }))).rejects.toThrow("not a web page");
  });

  it("reads the page's own character set", async () => {
    const body = Buffer.from([0x50, 0x6f, 0x6b, 0xe9]);
    expect((await fetchPage("https://e.com/a", async () => answer({ contentType: "text/html; charset=iso-8859-1", body }))).html).toBe("Poké");
  });
});
