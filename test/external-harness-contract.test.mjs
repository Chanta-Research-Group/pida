import test from "node:test";
import assert from "node:assert/strict";
import {
  parseExternalHarnessTarget,
  parseCapabilityDeclaration,
  parseDispatchRequest,
} from "../dist/external-harness-contract.js";

const validTarget = {
  supervisor_id: "sup-local",
  org_id: "org-1",
  agent_id: "agent-a",
  kind: "grok",
};

const validCapabilities = {
  schema: "external-harness.capabilities/0.1",
  target: validTarget,
  backend: { name: "grok", version: "1.0.52" },
  capabilities: {
    status: "agent-reported",
    resume: "kind-default",
    prompt: "digest-bound-dispatch",
    wait: true,
    cancel: false,
    tool_authorization: "unavailable",
    event_visibility: "status-only",
  },
};

const digestHex = "a".repeat(64);
const validDispatch = {
  request_id: "req-1",
  dispatch_receipt_id: "rcpt-1",
  target: validTarget,
  payload_digest: `sha256:${digestHex}`,
  expires_at: "2099-06-15T12:00:00Z",
};

test("parseExternalHarnessTarget accepts a valid target address", () => {
  assert.deepEqual(parseExternalHarnessTarget(validTarget), { ok: true, value: validTarget });
});

test("parseExternalHarnessTarget rejects invalid supervisor_id", () => {
  assert.equal(
    parseExternalHarnessTarget({ ...validTarget, supervisor_id: "Org" }).code,
    "SUPERVISOR_ID_INVALID",
  );
});

test("parseExternalHarnessTarget rejects a target without supervisor_id on the wire", () => {
  const { supervisor_id: _, ...noSupervisor } = validTarget;
  assert.equal(parseExternalHarnessTarget(noSupervisor).code, "EXTERNAL_HARNESS_TARGET_INVALID");
});

test("parseExternalHarnessTarget rejects invalid agent_id", () => {
  assert.equal(
    parseExternalHarnessTarget({ ...validTarget, agent_id: "" }).code,
    "AGENT_ID_INVALID",
  );
  assert.equal(
    parseExternalHarnessTarget({ ...validTarget, org_id: "/bad" }).code,
    "ORG_ID_INVALID",
  );
});

test("parseExternalHarnessTarget rejects unknown kind", () => {
  assert.equal(
    parseExternalHarnessTarget({ ...validTarget, kind: "other-cli" }).code,
    "KIND_INVALID",
  );
});

test("parseCapabilityDeclaration rejects tool_authorization other than unavailable", () => {
  const doc = structuredClone(validCapabilities);
  doc.capabilities.tool_authorization = "enforced";
  assert.equal(parseCapabilityDeclaration(doc).code, "TOOL_AUTHORIZATION_INVALID");
});

test("parseCapabilityDeclaration rejects unknown capability values", () => {
  const doc = structuredClone(validCapabilities);
  doc.capabilities.status = "inferred-from-screen";
  assert.equal(parseCapabilityDeclaration(doc).code, "CAPABILITY_STATUS_INVALID");
  const doc2 = structuredClone(validCapabilities);
  doc2.capabilities.event_visibility = "full-transcript";
  assert.equal(parseCapabilityDeclaration(doc2).code, "CAPABILITY_EVENT_VISIBILITY_INVALID");
});

test("parseCapabilityDeclaration round-trips a valid document", () => {
  const result = parseCapabilityDeclaration(validCapabilities);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, validCapabilities);
});

test("parseDispatchRequest rejects a malformed payload digest", () => {
  assert.equal(
    parseDispatchRequest({ ...validDispatch, payload_digest: "sha256:short" }).code,
    "PAYLOAD_DIGEST_INVALID",
  );
  assert.equal(
    parseDispatchRequest({ ...validDispatch, payload_digest: "deadbeef" }).code,
    "PAYLOAD_DIGEST_INVALID",
  );
});

test("parseDispatchRequest rejects an expired receipt time", () => {
  assert.equal(
    parseDispatchRequest({ ...validDispatch, expires_at: "2020-01-01T00:00:00Z" }).code,
    "DISPATCH_EXPIRED",
  );
});

test("parseDispatchRequest rejects a missing request_id", () => {
  const { request_id: _, ...noId } = validDispatch;
  assert.equal(parseDispatchRequest(noId).code, "REQUEST_ID_INVALID");
  assert.equal(
    parseDispatchRequest({ ...validDispatch, request_id: "" }).code,
    "REQUEST_ID_INVALID",
  );
});

test("parseDispatchRequest accepts a valid dispatch receipt request", () => {
  const result = parseDispatchRequest(validDispatch);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, validDispatch);
});

const beforeFeb2027 = Date.parse("2026-12-01T00:00:00Z");

test("parseDispatchRequest rejects impossible calendar dates without normalizing expiry", () => {
  const impossible = { ...validDispatch, expires_at: "2027-02-30T00:00:00Z" };
  assert.equal(parseDispatchRequest(impossible, beforeFeb2027).code, "EXPIRES_AT_INVALID");
});

test("parseDispatchRequest rejects fractional UTC seconds on expires_at", () => {
  assert.equal(
    parseDispatchRequest(
      { ...validDispatch, expires_at: "2027-01-01T00:00:00.5Z" },
      beforeFeb2027,
    ).code,
    "EXPIRES_AT_INVALID",
  );
  assert.equal(
    parseDispatchRequest(
      { ...validDispatch, expires_at: "2027-01-01T00:00:00.000Z" },
      beforeFeb2027,
    ).code,
    "EXPIRES_AT_INVALID",
  );
});