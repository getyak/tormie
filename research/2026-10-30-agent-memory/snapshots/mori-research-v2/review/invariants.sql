-- Archived research proposal; not an application migration or setup command.
-- DESIGN PATTERN ONLY. Not a DayPage migration, not executed or syntax-validated against a DB.
-- Must be reconciled with auth, ownership, source formats and release ADR before use.
-- Schema is intentionally separate; no production table is altered.
CREATE SCHEMA mori_review_draft;

CREATE TABLE mori_review_draft.tenant_barrier (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  policy_epoch bigint NOT NULL DEFAULT 0 CHECK (policy_epoch >= 0),
  visibility_epoch bigint NOT NULL DEFAULT 0 CHECK (visibility_epoch >= 0),
  PRIMARY KEY (realm_id, owner_id)
);

CREATE TABLE mori_review_draft.version_node (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  id uuid NOT NULL,
  node_kind text NOT NULL CHECK (node_kind IN
    ('record_revision','source_revision','claim_revision','artifact_revision','message_revision','asset')),
  eligible boolean NOT NULL DEFAULT true,
  content_hash bytea NOT NULL CHECK (octet_length(content_hash) = 32),
  PRIMARY KEY (realm_id, owner_id, id),
  FOREIGN KEY (realm_id, owner_id)
    REFERENCES mori_review_draft.tenant_barrier (realm_id, owner_id)
);

CREATE TABLE mori_review_draft.dependency_edge (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  derived_id uuid NOT NULL,
  source_id uuid NOT NULL,
  edge_kind text NOT NULL CHECK (edge_kind IN ('derived_from','evidence','references')),
  PRIMARY KEY (realm_id, owner_id, derived_id, source_id, edge_kind),
  CHECK (derived_id <> source_id),
  FOREIGN KEY (realm_id, owner_id, derived_id)
    REFERENCES mori_review_draft.version_node (realm_id, owner_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (realm_id, owner_id, source_id)
    REFERENCES mori_review_draft.version_node (realm_id, owner_id, id) ON DELETE RESTRICT
);
CREATE INDEX dependency_reverse ON mori_review_draft.dependency_edge
  (realm_id, owner_id, source_id, derived_id);
-- This schema only prevents self edges. Cycle/type compatibility checks belong to
-- controlled publication transactions under tenant_barrier, not a cross-row CHECK.

CREATE TABLE mori_review_draft.change_event (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  seq bigint NOT NULL CHECK (seq > 0),
  event_id uuid NOT NULL,
  node_id uuid NOT NULL,
  event_type text NOT NULL,
  policy_epoch bigint NOT NULL,
  visibility_epoch bigint NOT NULL,
  PRIMARY KEY (realm_id, owner_id, seq),
  UNIQUE (realm_id, owner_id, event_id),
  FOREIGN KEY (realm_id, owner_id, node_id)
    REFERENCES mori_review_draft.version_node (realm_id, owner_id, id) ON DELETE RESTRICT
);

-- Every writer must take THIS lock first, including delete/correction/revoke and
-- any import, Web, Native, MCP or automation path. Then lock concrete objects in
-- stable order. Do not call a provider while holding the DB transaction.
-- BEGIN;
-- SELECT * FROM mori_review_draft.tenant_barrier
-- WHERE realm_id=:realm AND owner_id=:owner FOR UPDATE;
-- Re-read exact source heads/epoch/eligibility and grant after acquiring the lock.
-- Insert immutable version_node and dependency edges, CAS current head/pointer.
-- UPDATE mori_review_draft.tenant_barrier SET last_seq=last_seq+1
-- WHERE realm_id=:realm AND owner_id=:owner RETURNING last_seq;
-- INSERT INTO mori_review_draft.change_event(...) VALUES(...);
-- COMMIT;
-- last_seq is a transactional counter, NOT nextval(). Assigning it under the
-- same per-tenant lock makes this tenant's visible events a committed prefix.

CREATE TABLE mori_review_draft.claim_confirmation (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  confirmation_id uuid NOT NULL,
  claim_revision_id uuid NOT NULL,
  content_hash bytea NOT NULL CHECK (octet_length(content_hash)=32),
  evidence_set_hash bytea NOT NULL CHECK (octet_length(evidence_set_hash)=32),
  confirmed_at timestamptz NOT NULL,
  PRIMARY KEY (realm_id, owner_id, confirmation_id),
  UNIQUE (realm_id, owner_id, claim_revision_id, content_hash, evidence_set_hash),
  FOREIGN KEY (realm_id, owner_id, claim_revision_id)
    REFERENCES mori_review_draft.version_node (realm_id, owner_id, id) ON DELETE RESTRICT
);
-- The controlled writer must also check node_kind='claim_revision', exact hash,
-- authenticated confirmer, current evidence eligibility and CAS version.
-- The FK alone does not implement those business checks.

-- No auth policies/GRANTs are supplied here. This pattern MUST NOT be exposed to
-- public roles. RLS, privileged workers, catalog seeds and lifecycle policies
-- need an owning implementation ADR and isolated database acceptance tests.
