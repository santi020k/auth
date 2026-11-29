---
"@santi020k/auth-cloudflare": minor
"@santi020k/auth-client": minor
---

Add opt-in native email OTP clients. `nativeClients: true` admits requests without an Origin header that send
`X-Santi-Auth-Client: native` to the email-code and sign-out routes and returns a signed bearer token in
`set-auth-token` instead of a cookie. `@santi020k/auth-client/native` adds a dependency-free client for React Native,
Expo, and other non-browser runtimes that stores the token through a consumer-provided secure store.
