---
"@santi020k/auth-hono": major
---

Release the stable 1.0 API. Breaking changes:

- Every default error response is `{ code, message }` with `Cache-Control: no-store`, including the CORS rejections.
  An unknown origin now returns the code `request_origin_not_allowed` instead of `origin_not_allowed`.
- `HonoMachineAuthErrorBody` requires `code` instead of `error`, so custom machine bodies use the same shape.
