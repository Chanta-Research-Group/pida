# External harness validators (`src/external-harness-contract.ts`)

Pida-side clarifications for `agent-session-contract/0.1` sections 8 and 9. The shared contract file bytes are fixed; this document records validation behavior only.

## `expires_at` on dispatch requests

- **UTC with `Z` only.** The wire form is `YYYY-MM-DDTHH:MM:SSZ` (whole seconds). **Fractional seconds are not accepted** (`2027-01-01T00:00:00.5Z` and millisecond forms are rejected).
- **Calendar round-trip.** After regex match, the timestamp is built with `Date.UTC` from the digit fields. The value is accepted only if UTC year, month, day, hour, minute, and second match those fields. Impossible calendar dates (for example `2027-02-30T00:00:00Z`) are rejected with `EXPIRES_AT_INVALID`; they are not normalized to a later instant.
- **Expiry vs clock.** `DISPATCH_EXPIRED` applies when the validated instant is not strictly after the validator clock (`nowMs` argument; default `Date.now()`).

## Target address

- **`supervisor_id` is required on the wire** in the target object `{ supervisor_id, org_id, agent_id, kind }`. A local UI may resolve a configured default before constructing the JSON; the validators do not infer a default.

## Capability declaration (`external-harness.capabilities/0.1`)

- **Closed vocabulary.** The `capabilities` object must have exactly the fields in section 8; enum values must match the contract. Extension fields or extra keys are rejected until a new schema version defines consumer behavior.
- **Event transport** is out of scope for this slice; types and validators do not define a producer event stream.