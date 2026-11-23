import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  bootstrapContextIssue,
  captureBootstrapCredential,
  parseRemoteTagOutput,
  planInitialPublication,
  planPublish,
  planTag,
  publicationEnvironment,
  publishThenVerify,
  readRegistryVersion,
  registryVersionUrl,
  verifyPublishedVersions,
} from "./registry.mjs";

void describe("planInitialPublication", () => {
  void it("accepts packages that already exist without bootstrap authority", () => {
    assert.equal(planInitialPublication({ allowInitialPublish: false, packageExists: true }), "existing");
  });

  void it("rejects an absent package during an ordinary release", () => {
    assert.equal(planInitialPublication({ allowInitialPublish: false, packageExists: false }), "reject");
  });

  void it("allows an absent package only in explicit bootstrap mode", () => {
    assert.equal(planInitialPublication({ allowInitialPublish: true, packageExists: false }), "bootstrap");
  });
});

void describe("bootstrapContextIssue", () => {
  void it("accepts an explicit GitHub Actions dispatch on main", () => {
    assert.equal(
      bootstrapContextIssue({
        allowInitialPublish: true,
        dryRun: false,
        eventName: "workflow_dispatch",
        githubActions: "true",
        ref: "refs/heads/main",
      }),
      null,
    );
  });

  void it("rejects mutating bootstrap mode outside the protected workflow context", () => {
    assert.match(
      bootstrapContextIssue({
        allowInitialPublish: true,
        dryRun: false,
        eventName: "",
        githubActions: "",
        ref: "",
      }),
      /workflow_dispatch on main/u,
    );
  });

  void it("allows local dry-run planning without publication authority", () => {
    assert.equal(
      bootstrapContextIssue({
        allowInitialPublish: true,
        dryRun: true,
        eventName: "",
        githubActions: "",
        ref: "",
      }),
      null,
    );
  });
});

void describe("publicationEnvironment", () => {
  const environment = {
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc-request-token",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
    NPM_BOOTSTRAP_TOKEN: "bootstrap-secret",
    NODE_AUTH_TOKEN: "stale-token",
    PATH: "/usr/bin",
  };

  void it("uses the bootstrap credential only for a missing package and removes OIDC inputs", () => {
    assert.deepEqual(
      publicationEnvironment({
        bootstrapToken: "bootstrap-secret",
        environment,
        initialPublication: "bootstrap",
      }),
      { NODE_AUTH_TOKEN: "bootstrap-secret", PATH: "/usr/bin" },
    );
  });

  void it("removes every long-lived npm credential from an existing-package OIDC publish", () => {
    assert.deepEqual(
      publicationEnvironment({
        bootstrapToken: "bootstrap-secret",
        environment,
        initialPublication: "existing",
      }),
      {
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc-request-token",
        ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.test/oidc",
        PATH: "/usr/bin",
      },
    );
  });

  void it("rejects an initial publication without the bootstrap credential", () => {
    assert.throws(
      () => publicationEnvironment({ environment, initialPublication: "bootstrap" }),
      /bootstrap credential is required/u,
    );
  });
});

void describe("captureBootstrapCredential", () => {
  void it("captures the bootstrap token and scrubs static credentials from the parent environment", () => {
    const environment = {
      NPM_BOOTSTRAP_TOKEN: "bootstrap-secret",
      NODE_AUTH_TOKEN: "stale-token",
      PATH: "/usr/bin",
    };

    assert.equal(captureBootstrapCredential(environment), "bootstrap-secret");
    assert.deepEqual(environment, { PATH: "/usr/bin" });
  });
});

void describe("planPublish", () => {
  void it("publishes a version that does not exist on the registry yet", () => {
    assert.equal(planPublish({ localIntegrity: "sha512-a", registryVersionExists: false }), "publish");
  });

  void it("skips a version whose published integrity matches the local build", () => {
    assert.equal(
      planPublish({ localIntegrity: "sha512-a", registryIntegrity: "sha512-a", registryVersionExists: true }),
      "skip-matches",
    );
  });

  void it("refuses to proceed when published integrity does not match the local build", () => {
    assert.equal(
      planPublish({ localIntegrity: "sha512-a", registryIntegrity: "sha512-b", registryVersionExists: true }),
      "error-mismatch",
    );
  });
});

void describe("planTag", () => {
  void it("creates a tag that does not exist yet", () => {
    assert.equal(planTag({ releaseCommit: "abc", remoteCommit: null, tagExists: false }), "create");
  });

  void it("accepts an existing tag that already points at the release commit", () => {
    assert.equal(planTag({ releaseCommit: "abc", remoteCommit: "abc", tagExists: true }), "already-correct");
  });

  void it("refuses to move an existing tag to a different commit", () => {
    assert.equal(planTag({ releaseCommit: "abc", remoteCommit: "def", tagExists: true }), "conflict");
  });
});

const exampleEntry = (name, overrides = {}) => ({
  decision: "publish",
  integrity: `sha512-${name}`,
  name: `@santi020k/${name}`,
  spec: `@santi020k/${name}@0.7.0`,
  version: "0.7.0",
  ...overrides,
});

// A deterministic clock: sleeping only advances virtual time, so backoff schedules and the overall
// timeout are asserted exactly without waiting.
const fakeClock = () => {
  const clock = {
    delays: [],
    nowMs: 0,
    now: () => clock.nowMs,
    sleep: (delayMs) => {
      clock.delays.push(delayMs);
      clock.nowMs += delayMs;
      return Promise.resolve();
    },
  };
  return clock;
};

const jsonResponse = (status, body) => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

void describe("registryVersionUrl", () => {
  void it("addresses the uncached version manifest of a scoped package", () => {
    assert.equal(
      registryVersionUrl("@santi020k/auth-example", "0.7.0"),
      "https://registry.npmjs.org/@santi020k%2Fauth-example/0.7.0",
    );
  });
});

void describe("readRegistryVersion", () => {
  const target = { name: "@santi020k/auth-example", version: "0.7.0" };

  void it("reads the version and integrity without credentials or caches", async () => {
    const requests = [];
    const published = await readRegistryVersion(target, {
      fetch: (url, init) => {
        requests.push({ init, url });
        return Promise.resolve(jsonResponse(200, { dist: { integrity: "sha512-a" }, version: "0.7.0" }));
      },
    });

    assert.deepEqual(published, { integrity: "sha512-a", version: "0.7.0" });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://registry.npmjs.org/@santi020k%2Fauth-example/0.7.0");
    assert.equal(requests[0].init.cache, "no-store");
    assert.deepEqual(requests[0].init.headers, { accept: "application/json", "cache-control": "no-cache" });
  });

  void it("reports a version that the registry does not serve yet as absent", async () => {
    const published = await readRegistryVersion(target, {
      fetch: () => Promise.resolve(jsonResponse(404, "version not found: 0.7.0")),
    });
    assert.equal(published, null);
  });

  void it("refuses to infer registry state from a server error or an incomplete manifest", async () => {
    await assert.rejects(
      readRegistryVersion(target, { fetch: () => Promise.resolve(jsonResponse(503, {})) }),
      /HTTP 503/u,
    );
    await assert.rejects(
      readRegistryVersion(target, { fetch: () => Promise.resolve(jsonResponse(200, { version: "0.7.0" })) }),
      /incomplete manifest/u,
    );
  });
});

void describe("verifyPublishedVersions", () => {
  void it("polls every package concurrently with a capped exponential backoff", async () => {
    const clock = fakeClock();
    const visibleAtMs = new Map([
      ["@santi020k/auth-fast", 0],
      ["@santi020k/auth-slow", 40_000],
    ]);
    const entries = [exampleEntry("auth-fast"), exampleEntry("auth-slow")];
    const retries = [];

    const results = await verifyPublishedVersions(entries, {
      now: clock.now,
      onRetry: (retry) => retries.push(retry),
      readVersion: ({ name, version }) =>
        Promise.resolve(
          clock.now() >= visibleAtMs.get(name) ? { integrity: `sha512-${name.split("/")[1]}`, version } : null,
        ),
      sleep: clock.sleep,
    });

    assert.deepEqual(
      results.map(({ attempts, spec, status }) => ({ attempts, spec, status })),
      [
        { attempts: 1, spec: "@santi020k/auth-fast@0.7.0", status: "verified" },
        { attempts: 6, spec: "@santi020k/auth-slow@0.7.0", status: "verified" },
      ],
    );
    assert.deepEqual(clock.delays, [2000, 4000, 8000, 15_000, 15_000]);
    assert.equal(retries.length, 5);
    assert.ok(retries.every((retry) => retry.spec === "@santi020k/auth-slow@0.7.0"));
  });

  void it("starts every registry read before any of them settles", async () => {
    const started = [];
    const pending = [];
    const verification = verifyPublishedVersions([exampleEntry("auth-a"), exampleEntry("auth-b")], {
      readVersion: ({ name, version }) => {
        started.push(name);
        return new Promise((resolve) => {
          pending.push(() => resolve({ integrity: `sha512-${name.split("/")[1]}`, version }));
        });
      },
    });

    assert.deepEqual(started, ["@santi020k/auth-a", "@santi020k/auth-b"]);
    for (const settle of pending) settle();
    assert.deepEqual(
      (await verification).map((result) => result.status),
      ["verified", "verified"],
    );
  });

  void it("keeps retrying through registry errors and stops at the overall timeout", async () => {
    const clock = fakeClock();
    const results = await verifyPublishedVersions([exampleEntry("auth-example")], {
      now: clock.now,
      readVersion: () => Promise.reject(new Error("registry unavailable")),
      sleep: clock.sleep,
      timeoutMs: 20_000,
    });

    assert.deepEqual(clock.delays, [2000, 4000, 8000, 6000]);
    assert.equal(results[0].status, "timeout");
    assert.equal(results[0].attempts, 5);
    assert.match(results[0].error.message, /registry unavailable/u);
  });

  void it("preserves the previous fifteen-minute window by default", async () => {
    const clock = fakeClock();
    const results = await verifyPublishedVersions([exampleEntry("auth-example")], {
      now: clock.now,
      readVersion: () => Promise.resolve(null),
      sleep: clock.sleep,
    });

    assert.equal(results[0].status, "timeout");
    assert.equal(clock.nowMs, 15 * 60 * 1000);
    assert.ok(clock.delays.every((delayMs) => delayMs <= 15_000));
  });

  void it("fails immediately when the registry serves a different artifact for the version", async () => {
    const clock = fakeClock();
    const results = await verifyPublishedVersions([exampleEntry("auth-example")], {
      now: clock.now,
      readVersion: ({ version }) => Promise.resolve({ integrity: "sha512-other", version }),
      sleep: clock.sleep,
    });

    assert.equal(results[0].status, "mismatch");
    assert.deepEqual(clock.delays, []);
  });

  void it("rejects invalid backoff settings before reading the registry", async () => {
    for (const options of [{ initialDelayMs: 0 }, { maxDelayMs: 1000 }, { timeoutMs: -1 }]) {
      await assert.rejects(verifyPublishedVersions([exampleEntry("auth-example")], options), /npm verification/u);
    }
  });
});

void describe("publishThenVerify", () => {
  const verified = (entries) =>
    Promise.resolve(entries.map((entry) => ({ attempts: 1, error: null, spec: entry.spec, status: "verified" })));

  void it("publishes every new version in order before one verification pass", async () => {
    const events = [];
    const plan = [exampleEntry("auth-a"), exampleEntry("auth-b", { decision: "skip-matches" }), exampleEntry("auth-c")];

    await publishThenVerify(plan, {
      publish: (entry) => events.push(`publish ${entry.name}`),
      verify: (entries) => {
        events.push(`verify ${entries.map((entry) => entry.name).join(",")}`);
        return verified(entries);
      },
    });

    assert.deepEqual(events, [
      "publish @santi020k/auth-a",
      "publish @santi020k/auth-c",
      "verify @santi020k/auth-a,@santi020k/auth-c",
    ]);
  });

  void it("publishes nothing and passes when a rerun finds every version already published", async () => {
    const plan = [exampleEntry("auth-a", { decision: "skip-matches" })];
    const results = await publishThenVerify(plan, {
      publish: () => assert.fail("an already published version must not be republished"),
      verify: verified,
    });
    assert.deepEqual(results, []);
  });

  void it("stops at the first failed publish but still verifies what was already published", async () => {
    const verifiedNames = [];
    const publishedNames = [];
    const plan = [exampleEntry("auth-a"), exampleEntry("auth-b"), exampleEntry("auth-c")];

    await assert.rejects(
      publishThenVerify(plan, {
        publish: (entry) => {
          if (entry.name === "@santi020k/auth-b") throw new Error("pnpm publish failed for auth-b.");
          publishedNames.push(entry.name);
        },
        verify: (entries) => {
          verifiedNames.push(...entries.map((entry) => entry.name));
          return verified(entries);
        },
      }),
      /pnpm publish failed for auth-b/u,
    );

    assert.deepEqual(publishedNames, ["@santi020k/auth-a"]);
    assert.deepEqual(verifiedNames, ["@santi020k/auth-a"]);
  });

  void it("fails the release when any published version does not verify", async () => {
    const plan = [exampleEntry("auth-a"), exampleEntry("auth-b")];
    await assert.rejects(
      publishThenVerify(plan, {
        publish: () => undefined,
        verify: () =>
          Promise.resolve([
            { attempts: 9, error: new Error("HTTP 503"), spec: plan[0].spec, status: "timeout" },
            { attempts: 1, error: null, spec: plan[1].spec, status: "mismatch" },
          ]),
      }),
      (error) => {
        assert.match(
          error.message,
          /auth-a@0\.7\.0 did not verify on npm after 9 attempts\. Last registry error: HTTP 503/u,
        );
        assert.match(error.message, /auth-b@0\.7\.0 is on npm with a different integrity/u);
        return true;
      },
    );
  });
});

void describe("parseRemoteTagOutput", () => {
  void it("uses the peeled commit for an annotated tag", () => {
    const output = ["tag-object\trefs/tags/v1.0.0", "release-commit\trefs/tags/v1.0.0^{}"].join("\n");
    assert.equal(parseRemoteTagOutput(output), "release-commit");
  });

  void it("uses the direct commit for a lightweight tag", () => {
    assert.equal(parseRemoteTagOutput("release-commit\trefs/tags/v1.0.0\n"), "release-commit");
  });

  void it("returns null for empty output", () => {
    assert.equal(parseRemoteTagOutput(""), null);
  });
});
