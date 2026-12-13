import { makeSignature, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";

/** Only the server can recover the signed session cookie inside a native credential. */
export function createNativeSessionTransport(secret: string) {
  let key: Promise<string> | undefined;
  const transportKey = () => (key ??= makeSignature("santi-auth/native-session/v1", secret));

  return {
    async seal(cookie: string): Promise<string> {
      return "native1." + (await symmetricEncrypt({ key: await transportKey(), data: cookie }));
    },
    async headers(incoming: Headers, cookieMode: "omit" | "preserve" = "omit"): Promise<Headers> {
      const headers = new Headers(incoming);
      const authorization = headers.get("Authorization") ?? "";
      headers.delete("Authorization");
      const match = /^Bearer native1\.([0-9a-f]{80,2040})$/iu.exec(authorization);
      if (cookieMode === "omit" || match) headers.delete("Cookie");
      if (match?.[1]) {
        const decryptionKey = await transportKey();
        try {
          const cookie = await symmetricDecrypt({ key: decryptionKey, data: match[1] });
          headers.set("Authorization", `Bearer ${cookie}`);
        } catch {
          // Treat invalid or retired credentials as unauthenticated.
        }
      }
      return headers;
    },
  };
}
