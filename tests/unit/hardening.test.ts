import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { decodeActivity, encodeActivity, hasLapsed, minutesFromCookie } =
  await import("@/lib/security/idle");
const { hmacHex, safeEqual } = await import("@/lib/security/signing");
const { parseClamdReply, scanWithTestEngine, ScannerUnavailableError } =
  await import("@/lib/security/malware-scanner");
const { mfaGate } = await import("@/lib/auth/mfa");
const { describeNotification } = await import("@/lib/notifications");

const SECRET = "test-only-signing-secret-0123456789abcdef";
const USER = "00000000-0000-4000-a000-000000000011";

describe("idle cookie (D52)", () => {
  it("round-trips for the same user and secret", async () => {
    const value = await encodeActivity(SECRET, {
      userId: USER,
      lastSeen: 1_700_000_000_000,
      minutes: 15,
    });
    expect(await decodeActivity(SECRET, value, USER)).toEqual({
      userId: USER,
      lastSeen: 1_700_000_000_000,
      minutes: 15,
    });
  });

  it("refuses a forged, edited or someone else's cookie", async () => {
    const value = await encodeActivity(SECRET, {
      userId: USER,
      lastSeen: 1_700_000_000_000,
      minutes: 15,
    });
    const [uid, seconds, , sig] = value.split(".");
    expect(await decodeActivity("another-secret-0123456789abcdef0123", value, USER)).toBeNull();
    expect(
      await decodeActivity(SECRET, `${uid}.${Number(seconds) + 3600}.15.${sig}`, USER),
    ).toBeNull();
    expect(await decodeActivity(SECRET, `${uid}.${seconds}.120.${sig}`, USER)).toBeNull();
    expect(await decodeActivity(SECRET, value, "00000000-0000-4000-a000-000000000012")).toBeNull();
    expect(await decodeActivity(SECRET, undefined, USER)).toBeNull();
    expect(await decodeActivity(SECRET, "garbage", USER)).toBeNull();
  });

  it("lapses only after the limit", () => {
    const a = { userId: USER, lastSeen: 0, minutes: 15 };
    expect(hasLapsed(a, 15 * 60_000)).toBe(false);
    expect(hasLapsed(a, 15 * 60_000 + 1)).toBe(true);
  });

  it("shows the browser a sane limit even from a bad cookie", () => {
    expect(minutesFromCookie(`${USER}.1.30.abc`)).toBe(30);
    expect(minutesFromCookie(`${USER}.1.999.abc`)).toBe(15);
    expect(minutesFromCookie(undefined)).toBe(15);
  });

  it("signs with HMAC-SHA256 and compares in constant time", async () => {
    // RFC 4231 test case 2.
    expect(await hmacHex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
    expect(safeEqual("abcd", "abcd")).toBe(true);
    expect(safeEqual("abcd", "abce")).toBe(false);
    expect(safeEqual("abcd", "abc")).toBe(false);
  });
});

describe("malware scanning (D53)", () => {
  const eicar = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

  it("the test engine finds the EICAR string anywhere in a file", () => {
    const pdf = new TextEncoder().encode(`%PDF-1.4\n${eicar}\n%%EOF`);
    expect(scanWithTestEngine(pdf)).toEqual({
      clean: false,
      engine: "test-scanner",
      signature: "EICAR-Test-File",
    });
    expect(scanWithTestEngine(new TextEncoder().encode("%PDF-1.4 fine"))).toEqual({
      clean: true,
      engine: "test-scanner",
    });
  });

  it("reads clamd replies and treats anything else as the scanner being unavailable", () => {
    expect(parseClamdReply("stream: OK\0")).toEqual({ clean: true, engine: "clamav" });
    expect(parseClamdReply("stream: Win.Test.EICAR_HDB-1 FOUND\0")).toEqual({
      clean: false,
      engine: "clamav",
      signature: "Win.Test.EICAR_HDB-1",
    });
    expect(() => parseClamdReply("INSTREAM size limit exceeded. ERROR\0")).toThrow(
      ScannerUnavailableError,
    );
  });
});

describe("two-step sign-in gate (D51)", () => {
  const base = { required: false, enrolled: false, strong: false, recoveryCodesLeft: 0 };
  it("sends staff to enrol, enrolled users to verify, and lets strong sessions through", () => {
    expect(mfaGate({ ...base, required: true })).toBe("enrol");
    expect(mfaGate({ ...base, required: true, enrolled: true })).toBe("verify");
    expect(mfaGate({ ...base, enrolled: true })).toBe("verify");
    expect(mfaGate({ ...base, required: true, enrolled: true, strong: true })).toBeNull();
    expect(mfaGate(base)).toBeNull();
  });
});

describe("Phase 8 notifications", () => {
  it("link to the right page and carry no detail", () => {
    expect(
      describeNotification("security.alert", { kind: "failed_lookups" }, "admin"),
    ).toMatchObject({
      key: "security_alert",
      href: "/admin/security",
    });
    expect(describeNotification("security.mfa_removed", {}, "doctor").href).toBe("/mfa");
    expect(describeNotification("document.quarantined", {}, "patient").href).toBe(
      "/patient/record",
    );
    expect(
      describeNotification("data_request.refusal_proposed", { kind: "erasure" }, "admin"),
    ).toMatchObject({ key: "data_request_refusal_proposed", href: "/admin/data-requests" });
  });
});
