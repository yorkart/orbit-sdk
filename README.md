# Orbit SDK

Plugin API v3 defines Git and IM operations, data models, the settings bridge,
archive format, upgrade contract and one-way IPC. Install only trusted packages.
Backend modules execute as ordinary Node.js code with the Server account's
filesystem, network and process access. A child process isolates failures.
It provides no security boundary. The host enforces business access to
projects, repositories and subscriptions.

## Package a connector

Use Node 24 or newer. Put api 3, id, name, version, origin, capabilities and
frontend.settings in plugin.json for IM. For Git provide git metadata and
SKILL.md. Optional nameI18n, description, descriptionI18n and icon fields
follow registry.schema.json. Icons contain only paths and fills. Localized
names use up to 12 language tags and 80 characters per name. For example,
`"nameI18n": {"zh-CN": "示例"}` travels with both the package and registry.
Use the locale, then its base language, then name. The stable plugin id
identifies subscriptions regardless of language. Hosts discover subscribers
through message.listen or git.listen. Sending alone does not imply listening.

Bundle your own dependencies into one self-contained ESM backend.js with a
default export containing handler functions. Use node: imports for builtins.
For example, a plugin can run esbuild with --bundle --platform=node --format=esm
before calling the CLI. Bundling, HTTP, WebSockets, command execution, token
caching and storage formats belong to the plugin. No install scripts run on
the host. The archive has a 2 MiB budget for all unpacked files.

Run orbit-plugin validate DIR, orbit-plugin build DIR --out dist and
orbit-plugin registry dist --name NAME --version VERSION [--base-url HTTPS_URL].
Validation checks syntax without evaluating backend code. Verify checksums.txt
and authenticate the publisher separately. Use a fresh registry and fresh
connections. Older registries, runtimes and grant declarations are unsupported.

## IPC

The host loads the default export in a child scoped to one connection and
installation. The IPC helper dispatch binds a fresh invocation context. Use
this.signal for cancellation, this.platform for identity and this.root for
private per-connection files when available. Metadata and UI operations must
work without credentials or a storage root. A module can outlive an invocation.
Key any token cache by credential generation and clear it on rejection.

CommandFrame and OutputFrame in index.d.ts define newline-delimited JSON,
with an 8 MiB frame limit. Initialize once, correlate invokes by ID and
number events from one per call. Ping, cancel and shutdown are control frames.
There are no host callbacks. Use this.report for Git writes and check results,
this.publish for Git batches and this.emit for IM events. Reject on failure.
Never put secrets or raw remote diagnostics in an error frame.

Listeners emit ready after connecting. Await emit before acknowledging a
provider message. Orbit journals valid messages before forwarding, replays
pending deliveries on restart and retires receipts after consumer admission.
Consumers maintain independent progress. Use stable source IDs for deduplication.

## Package lifecycle

Git and IM share one archive lifecycle. The host can start with an empty
external catalog. Installing, replacing or removing a package changes the
live catalog. No application restart or package-specific bootstrap is needed.
An offline archive uses the same manifest and handler checks. A local import
does not prove the identity of an official publisher.

Use `installationContract(plugin, archiveSha256)` from
`@yorkart/orbit-sdk/lifecycle` after checking the archive and manifest.
Store this small record with the source URL, even after uninstall.
Compare a proposed contract using `upgradeIssue(previous, next)`.
A changed archive needs a higher version. Preserve existing capabilities,
origins, Git review URLs, authentication, layout, artifact kind and features.
Use a new ID for incompatible changes. The host verifies publisher ownership and business access.

Stop old operations at publication. Retain per-connection data and per-consumer
acknowledgements. Discard incompatible page continuations when a version changes.

## Git workbench

Set `git.workbench` to true to declare `git.read`. Implement all five operations in
`GitWorkbench`. The host sends a normalized repository, verified identity and
connection-scoped authentication. It retains local paths, remote credentials
and branch discovery. `listPullRequests` lists the current user's reviews,
`pullRequest` supplies checks and discussions, and `pullRequestDiff` verifies the
requested file against the review and reads the pinned revisions. Bound file reads and
detect binary content. `repositoryInfo` returns
the project avatar and `commitLinks` resolves a full commit ID.

Declare `issuePath` with the issues feature. Its path is independent of
`reviewPath`. Use `preserveCase` for case-sensitive repository identities.
Changes to resource paths, normalization require a new ID.
Removing workbench access is an incompatible upgrade.

## Git connector

The CLI calls `defineGitConnector` for a manifest like this one.

```json
{
  "api": 3,
  "id": "internal-forge",
  "name": "Internal Forge",
  "version": "1.0.0",
  "origin": "https://git.example.org",
  "git": { "noun": "MR", "reviewPath": "-/merge_requests", "artifact": "merge_request", "layout": "nested" }
}
```

Orbit handles the global connection dialog, repository selection, matching, authorization, scheduling, cursors, deduplication and binding. Reviews use `/{repository}/{reviewPath}/{number}` on git.webOrigin or the API origin. Handlers read `this.platform.id` and `this.platform.webOrigin`. The defaults are PR, pull, nested repository paths and the artifact kind `<id>.review`. Use layout owner to require two path segments.

- Implement identity, verify, facts, pollIntake and pollPull. Return a stable account ID and login. Verify returns true or an access report for each repository.
- Return an event array or stream batches with `await this.publish({publish: events, next: page})` and return any remaining events. Use stable native IDs and timestamps. Ignore the configured account. For pollPull, resume a partial follow with the supplied continuation.
- In pollIntake, publish checkpoints after completed units. Return a paused result before reaching the host deadline.
- Enable git.replies and implement reply to send comments. Supply address on events and use the provided marker for deduplication. Perform writes only inside reply and report committed writes. The preflight feature adds prepareReply for read-only deduplication before the account and repository are rechecked. Return sent, gone or a plan with path and optional inline status. The plan is passed to reply.
- Optional features include issues, checks, inline-reply and markdown-mentions. The context feature adds read and five metadata handlers listed in GitHandlers. Keep metadata handlers pure.

See the GitHub and GitLab packages in orbit-plugins for full examples. Use a unique ID for an enterprise instance, update its service origins and skill, and build it in a private registry.

## Messaging

Notification handlers receive `{message, deliveryId, config, secret}`. Return true only on confirmed delivery. ui_NAME methods receive `{input, config}` without stored credentials. Settings call window.orbit.ready(), getContext(), getConfig(), setDirty(boolean), invoke(name, input), saveConfig(value, revision, secret) and close(). All calls return promises. Save returns `{id, revision}`. Omit the secret to preserve it. Store credentials in the secret field because the settings page can read value.

## Host and plugin boundaries

Use `validateRegistry`, `validateConnector` and `requiredHandlers` at the host boundary.
These pure checks cover shape and operations. The host authenticates the publisher,
checks archive integrity, authorizes business actions and controls process lifetime.

The complete IM event, encoded as UTF-8 JSON, must fit `maxImEventBytes` (1 MiB).
Await `this.emit` before acknowledging upstream. On rejection, leave delivery
unacknowledged. Live messages retain their payload for every eligible consumer
until that consumer commits, even when the plugin supports history.

Throw `ImFailure` from `@yorkart/orbit-sdk/im-events` for public IM errors.
Choose configuration, credentials, authorization, gone, invalid or api and
supply a sanitized message, optional numeric code and explicit retryability.
Do not include raw provider errors. Return only success values from handlers.
A cancelled invocation must stop external activity and release resources before
settling. The child sends a terminal `cancelled` frame after cleanup. The host
waits for that frame or worker termination before replacing a listener.

Use `this.root` as the private working directory. Regular files, hidden files
and subdirectories survive verified configuration updates. Do not use links,
sockets or device files in persistent storage. The host owns the separate
delivery journal. Metadata and preview calls have no persistent directory.

## IM message attachments

SDK 4 keeps Plugin API v3 and replaces the IM attachment contract. Declare
`message.attachment` and implement `readAttachment`. Emit ordered `attachments`
on live events, history and context messages. Each entry has an opaque `id`
unique within that message, a `kind` of `image`, `file`, `audio` or `video`, and
optional `name`, `size` in bytes and `mimeType`. Use at most 256 entries. Keep
bytes, credentials, paths and temporary download URLs out of message events.

The caller supplies the original chat, messageId, attachment and a byte offset
aligned to `imAttachmentChunkBytes` (4 MiB). Return `{offset,total,bytes}` with
the total byte count and canonical base64 for exactly one block or the remaining
bytes. An empty file returns offset and total zero with an empty string.
The host can cancel or repeat any read. Reject unavailable ranges. The
`@yorkart/orbit-sdk/im-events` predicates validate the model, requests and
responses. Rebuild attachment providers before deploying this contract.
