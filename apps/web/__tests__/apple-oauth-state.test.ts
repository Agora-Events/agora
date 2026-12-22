import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import jwt from "jsonwebtoken";
import { clearAppleUserStore, getAppleUserBySub } from "@/lib/apple-users";

const APPLE_CLIENT_ID = "com.agora.events.web";
const APPLE_ISSUER = "https://appleid.apple.com";

// In-memory cookie jar backing the next/headers mock, so the route's
// `cookies()` calls can be observed and primed from the test.
let cookieJar: Map<string, string>;

let primaryPrivateKey: CryptoKey;
let primaryPublicJwk: JWK;
let roguePrivateKey: CryptoKey;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  }),
}));

async function signAppleIdToken(
  payload: Record<string, unknown>,
  options: {
    privateKey?: CryptoKey;
    kid?: string;
    issuer?: string;
    audience?: string;
    expiresIn?: string | number;
  } = {}
): Promise<string> {
  const builder = new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: options.kid ?? "apple-key-1" })
    .setIssuer(options.issuer ?? APPLE_ISSUER)
    .setAudience(options.audience ?? APPLE_CLIENT_ID)
    .setIssuedAt();

  if (options.expiresIn !== undefined) {
    builder.setExpirationTime(options.expiresIn);
  } else {
    builder.setExpirationTime("10m");
  }

  return builder.sign(options.privateKey ?? primaryPrivateKey);
}

function mockAppleEndpoints(idToken: string) {
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "https://appleid.apple.com/auth/token") {
      return new Response(JSON.stringify({ id_token: idToken }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url === "https://appleid.apple.com/auth/keys") {
      return new Response(JSON.stringify({ keys: [primaryPublicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;
}

describe("Apple OAuth route (#1986, #1987)", () => {
  beforeAll(async () => {
    const primary = await generateKeyPair("RS256");
    primaryPrivateKey = primary.privateKey;
    primaryPublicJwk = {
      ...(await exportJWK(primary.publicKey)),
      kid: "apple-key-1",
      use: "sig",
      alg: "RS256",
    };

    const rogue = await generateKeyPair("RS256");
    roguePrivateKey = rogue.privateKey;
  });

  beforeEach(async () => {
    cookieJar = new Map();
    clearAppleUserStore();
    process.env.APPLE_CLIENT_ID = APPLE_CLIENT_ID;
    const { clearAppleJwksCache } = await import("@/app/api/auth/apple/route");
    clearAppleJwksCache();
    vi.restoreAllMocks();
  });

  it("starts the redirect with a freshly generated state stored in a cookie", async () => {
    const { GET } = await import("@/app/api/auth/apple/route");

    const res = await GET(new Request("http://localhost:3000/api/auth/apple"));

    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    const location = new URL(res.headers.get("location")!);
    expect(location.hostname).toBe("appleid.apple.com");

    const state = location.searchParams.get("state");
    expect(state).toBeTruthy();
    expect(cookieJar.get("apple_oauth_state")).toBe(state);
  });

  it("accepts a valid RS256 Apple ID token and stores sub + email on first sign-in", async () => {
    cookieJar.set("apple_oauth_state", "matching-state-value");
    const idToken = await signAppleIdToken({ email: "alice@example.com", sub: "apple-sub-1" });
    mockAppleEndpoints(idToken);

    const { GET } = await import("@/app/api/auth/apple/route");
    const res = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=abc123&state=matching-state-value")
    );

    expect(res.headers.get("location")).toContain("/home");
    expect(cookieJar.has("apple_oauth_state")).toBe(false);
    expect(getAppleUserBySub("apple-sub-1")?.email).toBe("alice@example.com");

    const sessionJwt = cookieJar.get("auth_token");
    expect(sessionJwt).toBeTruthy();
    const decodedSession = jwt.decode(sessionJwt!) as { email: string; sub: string };
    expect(decodedSession.email).toBe("alice@example.com");
    expect(decodedSession.sub).toBe("apple-sub-1");
  });

  it("resumes the stored account on a second sign-in when Apple omits email", async () => {
    const { GET } = await import("@/app/api/auth/apple/route");

    // First sign-in with email
    cookieJar.set("apple_oauth_state", "state-1");
    mockAppleEndpoints(await signAppleIdToken({ email: "returning@example.com", sub: "apple-sub-2" }));
    const firstRes = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=code1&state=state-1")
    );
    expect(firstRes.headers.get("location")).toContain("/home");

    // Second sign-in without email in token
    cookieJar.set("apple_oauth_state", "state-2");
    mockAppleEndpoints(await signAppleIdToken({ sub: "apple-sub-2" }));
    const secondRes = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=code2&state=state-2")
    );
    expect(secondRes.headers.get("location")).toContain("/home");

    const sessionJwt = cookieJar.get("auth_token");
    const decodedSession = jwt.decode(sessionJwt!) as { email: string; sub: string };
    expect(decodedSession.email).toBe("returning@example.com");
    expect(decodedSession.sub).toBe("apple-sub-2");
  });

  it("redirects to /auth with guidance when no stored record and no email exist (no stub email)", async () => {
    cookieJar.set("apple_oauth_state", "state-no-record");
    mockAppleEndpoints(await signAppleIdToken({ sub: "unknown-apple-sub" }));

    const { GET } = await import("@/app/api/auth/apple/route");
    const res = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=code3&state=state-no-record")
    );

    const location = res.headers.get("location")!;
    expect(location).toContain("/auth?error=");
    expect(location).not.toContain("apple.oauth.stub");
    expect(cookieJar.has("auth_token")).toBe(false);
  });

  it("rejects an ID token signed by a different key", async () => {
    cookieJar.set("apple_oauth_state", "state-bad-sig");
    const badToken = await signAppleIdToken(
      { email: "attacker@example.com", sub: "sub-bad" },
      { privateKey: roguePrivateKey }
    );
    mockAppleEndpoints(badToken);

    const { GET } = await import("@/app/api/auth/apple/route");
    const res = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=abc&state=state-bad-sig")
    );

    expect(res.headers.get("location")).toContain("/auth?error=Invalid%20ID%20token");
    expect(cookieJar.has("auth_token")).toBe(false);
  });

  it("rejects an ID token with the wrong audience or expired exp", async () => {
    const { GET } = await import("@/app/api/auth/apple/route");

    cookieJar.set("apple_oauth_state", "state-bad-aud");
    mockAppleEndpoints(
      await signAppleIdToken(
        { email: "a@b.com", sub: "sub-aud" },
        { audience: "com.wrong.client" }
      )
    );
    const badAudRes = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=abc&state=state-bad-aud")
    );
    expect(badAudRes.headers.get("location")).toContain("/auth?error=Invalid%20ID%20token");

    cookieJar.set("apple_oauth_state", "state-expired");
    mockAppleEndpoints(
      await signAppleIdToken(
        { email: "a@b.com", sub: "sub-exp" },
        { expiresIn: -60 }
      )
    );
    const expiredRes = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=abc&state=state-expired")
    );
    expect(expiredRes.headers.get("location")).toContain("/auth?error=Invalid%20ID%20token");
  });

  it("rejects the callback when the returned state does not match the cookie", async () => {
    cookieJar.set("apple_oauth_state", "expected-state");
    global.fetch = vi.fn();

    const { GET } = await import("@/app/api/auth/apple/route");
    const res = await GET(
      new Request("http://localhost:3000/api/auth/apple?code=abc123&state=wrong-state")
    );

    expect(res.headers.get("location")).toContain("/auth?error=");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(cookieJar.has("apple_oauth_state")).toBe(false);
  });

  it("handles POST (form_post) callbacks with state verification", async () => {
    cookieJar.set("apple_oauth_state", "post-state");
    mockAppleEndpoints(await signAppleIdToken({ email: "post@example.com", sub: "sub-post" }));

    const { POST } = await import("@/app/api/auth/apple/route");
    const req = {
      url: "http://localhost:3000/api/auth/apple",
      formData: async () => {
        const fd = new FormData();
        fd.set("code", "abc123");
        fd.set("state", "post-state");
        return fd;
      },
    } as unknown as Request;

    const res = await POST(req);
    expect(res.headers.get("location")).toContain("/home");
    expect(cookieJar.has("apple_oauth_state")).toBe(false);
  });
});
