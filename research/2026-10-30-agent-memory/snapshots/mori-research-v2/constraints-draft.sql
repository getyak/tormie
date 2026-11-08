-- Archived research proposal; not an application migration or setup command.
-- MORI V2 DESIGN DRAFT ONLY. NOT A DAYPAGE MIGRATION. NOT EXECUTED.
-- Illustrates tenant-bound identity/typed edges/non-null dedup and transactional sequence.
-- Application publishing, cycle/type rules, auth, encryption and deletion workers remain required.
CREATE SCHEMA mori_design;
REVOKE ALL ON SCHEMA mori_design FROM PUBLIC;

CREATE TABLE mori_design.tenant_barrier (
  realm_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  acl_epoch bigint NOT NULL DEFAULT 0,
  visibility_epoch bigint NOT NULL DEFAULT 0,
  deletion_epoch bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (realm_id, owner_id)
);
CREATE TABLE mori_design.node (
  realm_id uuid NOT NULL, owner_id uuid NOT NULL, node_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('record_revision','source_revision','asset','claim_revision','artifact_revision','message_revision')),
  content_hash bytea NOT NULL CHECK (octet_length(content_hash)=32),
  PRIMARY KEY(realm_id,owner_id,node_id),
  UNIQUE(realm_id,owner_id,node_id,kind),
  FOREIGN KEY(realm_id,owner_id) REFERENCES mori_design.tenant_barrier(realm_id,owner_id)
);
CREATE TABLE mori_design.dependency (
  realm_id uuid NOT NULL, owner_id uuid NOT NULL,
  from_node uuid NOT NULL, from_kind text NOT NULL,
  to_node uuid NOT NULL, to_kind text NOT NULL,
  edge_kind text NOT NULL CHECK(edge_kind IN ('evidence','derives','cites','source_parent')),
  PRIMARY KEY(realm_id,owner_id,from_node,to_node,edge_kind),
  CHECK(from_node<>to_node),
  FOREIGN KEY(realm_id,owner_id,from_node,from_kind) REFERENCES mori_design.node(realm_id,owner_id,node_id,kind),
  FOREIGN KEY(realm_id,owner_id,to_node,to_kind) REFERENCES mori_design.node(realm_id,owner_id,node_id,kind)
  -- Multi-edge cycles require controlled publishing procedure under tenant lock; CHECK alone is insufficient.
);
CREATE INDEX dependency_reverse ON mori_design.dependency(realm_id,owner_id,to_node,from_node);
CREATE TABLE mori_design.change_event (
  realm_id uuid NOT NULL, owner_id uuid NOT NULL,
  seq bigint NOT NULL CHECK(seq>0), event_id uuid NOT NULL,
  resource_id uuid NOT NULL, revision_node_id uuid NOT NULL,
  event_type text NOT NULL, schema_version int NOT NULL DEFAULT 2,
  PRIMARY KEY(realm_id,owner_id,seq), UNIQUE(realm_id,owner_id,event_id),
  FOREIGN KEY(realm_id,owner_id,revision_node_id) REFERENCES mori_design.node(realm_id,owner_id,node_id)
  -- Keep minimal tombstone node identities through purge; remove content separately.
);
CREATE TABLE mori_design.sync_receipt (
  realm_id uuid NOT NULL, owner_id uuid NOT NULL, op_id uuid NOT NULL,
  payload_hash bytea NOT NULL CHECK(octet_length(payload_hash)=32),
  accepted_seq bigint NOT NULL,
  PRIMARY KEY(realm_id,owner_id,op_id),
  FOREIGN KEY(realm_id,owner_id,accepted_seq) REFERENCES mori_design.change_event(realm_id,owner_id,seq)
);
CREATE TABLE mori_design.snapshot_item (
  realm_id uuid NOT NULL,owner_id uuid NOT NULL,snapshot_id uuid NOT NULL,
  ordinal bigint NOT NULL,high_watermark bigint NOT NULL,revision_node_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY(realm_id,owner_id,snapshot_id,ordinal),
  FOREIGN KEY(realm_id,owner_id,revision_node_id) REFERENCES mori_design.node(realm_id,owner_id,node_id)
);
-- Default deny; no client policies are supplied in this sketch.
ALTER TABLE mori_design.tenant_barrier ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.tenant_barrier FORCE ROW LEVEL SECURITY;
ALTER TABLE mori_design.node ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.node FORCE ROW LEVEL SECURITY;
ALTER TABLE mori_design.dependency ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.dependency FORCE ROW LEVEL SECURITY;
ALTER TABLE mori_design.change_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.change_event FORCE ROW LEVEL SECURITY;
ALTER TABLE mori_design.sync_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.sync_receipt FORCE ROW LEVEL SECURITY;
ALTER TABLE mori_design.snapshot_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE mori_design.snapshot_item FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA mori_design FROM PUBLIC;
-- Runtime procedure sketch (not executable as pasted):
-- BEGIN;
-- SELECT * FROM tenant_barrier WHERE realm_id=$1 AND owner_id=$2 FOR UPDATE;
-- Check auth/grant, CAS, source eligibility, edge DAG; no network inside transaction.
-- UPDATE tenant_barrier SET last_seq=last_seq+1,... RETURNING last_seq;
-- INSERT immutable node/content, dependencies, change_event and receipt atomically.
-- COMMIT;
-- All gateways, including deletion and background compiler, MUST share this order.
