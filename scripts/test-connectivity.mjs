// Automated unit tests for minimal connectivity & error classification helper.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import ts from "typescript";

const tempDir = mkdtempSync(join(tmpdir(), "dms-conn-test-"));
const src = readFileSync("src/lib/connectivity.ts", "utf8");
const out = ts.transpileModule(src, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
  },
  fileName: "src/lib/connectivity.ts",
});
const modPath = join(tempDir, "connectivity.mjs");
writeFileSync(modPath, out.outputText, "utf8");

const {
  classifyHttpFailure,
  classifyThrownError,
  OFFLINE_REQUIRED_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
  SERVER_UNAVAILABLE_MESSAGE,
} = await import(pathToFileURL(modPath).href);

test.after(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

test("HTTP 4xx preserves exact invalid credential / client error message", () => {
  const res = classifyHttpFailure(401, "Invalid SP Number or Password.", "Login failed.");
  assert.equal(res.kind, "client_error");
  assert.equal(res.message, "Invalid SP Number or Password.");
});

test("HTTP 5xx is classified as server unavailable (not no internet)", () => {
  const res = classifyHttpFailure(503, "", "Login failed.");
  assert.equal(res.kind, "server_unavailable");
  assert.equal(res.message, SERVER_UNAVAILABLE_MESSAGE);
});

test("Timeout is distinguished from offline and server errors", () => {
  const res = classifyThrownError(new DOMException("aborted", "AbortError"), { timedOut: true });
  assert.equal(res.kind, "timeout");
  assert.equal(res.message, REQUEST_TIMEOUT_MESSAGE);
});

test("Malformed JSON is classified as invalid_response", () => {
  const res = classifyThrownError(new SyntaxError("Unexpected token <"), {
    invalidResponseMessage: "Sign-in could not be confirmed. Please try again.",
  });
  assert.equal(res.kind, "invalid_response");
  assert.equal(res.message, "Sign-in could not be confirmed. Please try again.");
});

test("Offline browser reports exact required message; online failure reports server unavailable", () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    const off = classifyThrownError(new TypeError("Failed to fetch"));
    assert.equal(off.kind, "offline");
    assert.equal(off.message, OFFLINE_REQUIRED_MESSAGE);

    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });
    const srv = classifyThrownError(new TypeError("Failed to fetch"));
    assert.equal(srv.kind, "server_unavailable");
    assert.equal(srv.message, SERVER_UNAVAILABLE_MESSAGE);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, "navigator", prevDescriptor);
    } else {
      delete globalThis.navigator;
    }
  }
});
