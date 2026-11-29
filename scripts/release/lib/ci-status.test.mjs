import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { evaluateCiRuns, readCiRuns, resolveCiTrust } from "./ci-status.mjs";

const sha = "a".repeat(40);
const otherSha = "b".repeat(40);
const run = (overrides = {}) => ({
  conclusion: "success",
  created_at: "2026-11-22T10:00:00Z",
  event: "push",
  head_sha: sha,
  id: 1,
  path: ".github/workflows/ci.yml",
  status: "completed",
  ...overrides,
});
const jsonResponse = (status, body) => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

void describe("evaluateCiRuns", () => {
  void it("trusts a completed successful full run for the exact commit", () => {
    assert.deepEqual(evaluateCiRuns({ runs: [run()], sha }), {
      reason: `CI run 1 succeeded for ${sha}.`,
      trusted: true,
    });
    assert.equal(evaluateCiRuns({ runs: [run({ event: "workflow_dispatch" })], sha }).trusted, true);
  });

  void it("requires validation when no run matches the commit, workflow, or full-gate event", () => {
    for (const runs of [
      [],
      [run({ head_sha: otherSha })],
      [run({ path: ".github/workflows/codeql.yml" })],
      [run({ event: "pull_request" })],
    ]) {
      assert.equal(evaluateCiRuns({ runs, sha }).trusted, false);
    }
  });

  void it("requires validation while CI is unfinished or did not succeed", () => {
    for (const overrides of [
      { conclusion: null, status: "in_progress" },
      { conclusion: null, status: "queued" },
      { conclusion: "failure" },
      { conclusion: "cancelled" },
      { conclusion: "skipped" },
    ]) {
      const decision = evaluateCiRuns({ runs: [run(overrides)], sha });
      assert.equal(decision.trusted, false);
      assert.match(decision.reason, /newest full CI run/u);
    }
  });

  void it("lets a newer failed run override an older success for the same commit", () => {
    const runs = [
      run({ created_at: "2026-11-22T10:00:00Z", id: 1 }),
      run({ conclusion: "failure", created_at: "2026-11-22T11:00:00Z", id: 2 }),
    ];
    assert.equal(evaluateCiRuns({ runs, sha }).trusted, false);
    assert.equal(evaluateCiRuns({ runs: runs.toReversed(), sha }).trusted, false);
  });

  void it("requires validation for malformed input", () => {
    assert.equal(evaluateCiRuns({ runs: [run({ head_sha: "main" })], sha: "main" }).trusted, false);
    assert.equal(evaluateCiRuns({ runs: undefined, sha }).trusted, false);
    assert.equal(evaluateCiRuns({ runs: [null, "run", 3], sha }).trusted, false);
  });
});

void describe("readCiRuns", () => {
  void it("asks GitHub for the CI workflow runs of the exact commit", async () => {
    const requests = [];
    const runs = await readCiRuns({
      fetch: (url, init) => {
        requests.push({ init, url: String(url) });
        return Promise.resolve(jsonResponse(200, { workflow_runs: [run()] }));
      },
      repository: "santi020k/auth",
      sha,
      token: "example-token",
    });

    assert.deepEqual(runs, [run()]);
    assert.equal(
      requests[0].url,
      `https://api.github.com/repos/santi020k/auth/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`,
    );
    assert.equal(requests[0].init.headers.authorization, "Bearer example-token");
  });

  void it("rejects missing configuration before any request", async () => {
    const fetch = () => assert.fail("no request is expected");
    await assert.rejects(readCiRuns({ fetch, repository: "", sha, token: "example-token" }), /repository/u);
    await assert.rejects(readCiRuns({ fetch, repository: "santi020k/auth", sha, token: "" }), /token is required/u);
  });
});

void describe("resolveCiTrust", () => {
  const request = { repository: "santi020k/auth", sha, token: "example-token" };

  void it("trusts CI only after reading a successful run", async () => {
    const decision = await resolveCiTrust({
      ...request,
      fetch: () => Promise.resolve(jsonResponse(200, { workflow_runs: [run()] })),
    });
    assert.equal(decision.trusted, true);
  });

  void it("falls back to validation when GitHub cannot be read, without exposing the token", async () => {
    for (const fetch of [
      () => Promise.resolve(jsonResponse(403, {})),
      () => Promise.reject(new Error("network unreachable")),
      () => Promise.resolve(jsonResponse(200, {})),
    ]) {
      const decision = await resolveCiTrust({ ...request, fetch });
      assert.equal(decision.trusted, false);
      assert.doesNotMatch(decision.reason, /example-token/u);
    }
  });
});
