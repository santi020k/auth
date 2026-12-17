---
"@santi020k/auth-cloudflare": minor
---

Let users review their connected agents and disconnect one without affecting the others, through
`agentAccess.listConnections` and `agentAccess.disconnectClient`. Report agent connections, denials, rejected tokens,
action approvals, and disconnects through `onSecurityEvent`. Stop listing `offline_access` in the protected resource
metadata and challenges, as the MCP authorization specification recommends. No D1 migration is required.
