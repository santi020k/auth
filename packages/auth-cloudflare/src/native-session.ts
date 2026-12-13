import { constantTimeEqual, makeSignature, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";

function nativeKey(secret: string) {
  let key: Promise<string> | undefined;
  return { secret, derive: () => (key ??= makeSignature("santi-auth/native-session/v1", secret)) };
}

async function resignCookie(cookie: string, previousSecret: string, currentSecret: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(cookie);
  } catch {
    return null;
  }
  const separator = decoded.lastIndexOf(".");
  if (separator < 1) return null;
  const token = decoded.slice(0, separator);
  const signature = decoded.slice(separator + 1);
  if (!constantTimeEqual(signature, await makeSignature(token, previousSecret))) return null;
  return encodeURIComponent(`${token}.${await makeSignature(token, currentSecret)}`);
}

/** Only the server can recover the signed session cookie inside a native credential. */
export function createNativeSessionTransport(secret: string, retainedSecrets: readonly string[]) {
  const active = nativeKey(secret);
  const retained = [...new Set(retainedSecrets)].filter((value) => value !== secret).map(nativeKey);
  const keys = [active, ...retained];

  async function open(ciphertext: string): Promise<string | null> {
    for (const key of keys) {
      const cookie = await symmetricDecrypt({ key: await key.derive(), data: ciphertext }).catch(() => null);
      if (!cookie) continue;
      // Better Auth's bearer and cookie helpers verify only the active session secret.
      return key === active ? cookie : resignCookie(cookie, key.secret, active.secret);
    }
    return null;
  }

  return {
    async seal(cookie: string): Promise<string> {
      return "native1." + (await symmetricEncrypt({ key: await active.derive(), data: cookie }));
    },
    async headers(incoming: Headers, cookieMode: "omit" | "preserve" = "omit"): Promise<Headers> {
      const headers = new Headers(incoming);
      const authorization = headers.get("Authorization") ?? "";
      headers.delete("Authorization");
      const match = /^Bearer native1\.([0-9a-f]{80,2040})$/iu.exec(authorization);
      if (cookieMode === "omit" || match) headers.delete("Cookie");
      const ciphertext = match?.[1];
      const signed = ciphertext ? await open(ciphertext) : null;
      if (signed) headers.set("Authorization", `Bearer ${signed}`);
      return headers;
    },
  };
}
