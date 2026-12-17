---
"@santi020k/auth-client": major
---

Release the stable 1.0 client.

- `baseURL` follows the server's origin rule: HTTP is accepted on `[::1]` as well as `localhost` and `127.0.0.1`, and
  an origin with a user name or password is refused with `auth_client_base_url_invalid`.
- `basePath` follows the server's path rule. A path with characters other than letters, digits, `/`, `_` and `-`, or
  with a query or fragment, is refused with `auth_client_base_path_invalid` when the client is created.
