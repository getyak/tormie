# Tormie A2A connector for AgentRoom

This optional connector serves one explicitly bound Tormie workspace per
instance. It uses the workspace's hosted Tormie Agent for ordinary conversation
and authorized note research. The AgentRoom envelope supplies the addressed
request. The connector forwards those words and retains the task identity.

## Setup

1. On the intended Tormie service, sign in to the workspace that should receive
   the requests. In Web
   Settings → Developer access, enter a credential name and choose
   **Create AgentRoom credential**. This issues a 30-day token scoped to
   `agent:run`, `messages:read`, `messages:write`, `records:read`, `space:read`
   and `notes:propose`. The service binds it to a new dedicated Tormie
   conversation and limits access to that conversation, its public-facing
   Agent profile, and reviewed note requests. The settings show the
   workspace ID and let the owner revoke the credential. For existing
   manually configured integrations, the connector also accepts an existing
   scoped token and explicit conversation ID.
2. Write a JSON settings file owned by the connector service user, with mode
   0600. Include `api_origin`, `app_origin`, `gateway_origin`, the workspace's
   `user_id`, `api_token`, a distinct
   random URL-safe `connector_token` (at least 43 characters), `listen_port`,
   and an absolute `database` path in a private directory. Each origin is an
   exact HTTPS origin or a loopback origin. The review opens on the app origin, using the same Tormie login as saved records.
3. Run `node scripts/serve-tormie-a2a.mjs /absolute/path/settings.json` on the
   workspace's authorized host. Expose only the intended loopback address or
   the approved HTTPS gateway for `/.well-known/agent-card.json` and
   `/a2a/*`. Enter the gateway and connector credential in AgentRoom's
   **Add Agent** flow. Keep the upstream API token in the connector.
4. In the AgentRoom private conversation, use the message action to prepare a
   text note or enter one of the explicit requests below. Open the review in
   Tormie. After choosing Save, check the original AgentRoom task for the saved
   version and link.

```text
/tormie create
The words to save as an original.
```

```text
/tormie update RECORD-UUID EXPECTED-VERSION
The complete replacement text.
```

The authenticated Agent Card advertises `tormie_note_actions` when both the
service feature and the proposal scope are available. A review task returns a
`tormie.note-review` data part with its exact review URL. A saved task returns
`tormie.note-saved` with the saved record ID, version and link. The proposed
text stays in the authenticated Tormie review. The connector uses the same
dispatch ID for retries, and task readback does not submit a new proposal.

This release describes text proposals. Account authorization, service
deployment and AgentRoom connection setup are verified per environment.
