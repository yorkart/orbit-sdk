# Orbit SDK

Use Node 24. Run `npm ci --ignore-scripts`, `npm test` and `npm pack` in this checkout.
Install the resulting tarball in the project that maintains your connector sources.

## Build and distribute

```sh
npm install --no-save --ignore-scripts /path/to/yorkart-orbit-sdk-2.0.0.tgz
npx orbit-plugin validate plugins
npx orbit-plugin build plugins --out dist
npx orbit-plugin registry dist --name "Internal plugins" --version r42 --base-url https://artifacts.example.org/r42/
```

Use a fresh output directory for each release. The first two commands also accept one
connector directory such as `plugins/company-git`. Validation checks source metadata,
files and backend syntax without evaluating the backend. Build produces deterministic
`<id>-<version>.orbit` ZIP archives. The last command reads only those archives and
generates `registry.json` and `checksums.txt`. Omit the base URL to use paths relative
to the index. Publish immutable archives before updating the index URL.

You may implement your own publisher. Register one HTTPS index URL in Orbit.
The SDK exports `registry.schema.json` and TypeScript declarations. An index contains
a release version independent of each plugin version. A minimal index looks like this
with illustrative size and digest values.

```json
{
  "schemaVersion": 2,
  "name": "Internal plugins",
  "version": "r42",
  "plugins": [{
    "api": 2,
    "type": "connector",
    "id": "company-git",
    "name": "Company Git",
    "version": "1.0.0",
    "origin": "https://git.example.org",
    "capabilities": ["git.listen"],
    "distribution": {
      "url": "https://artifacts.example.org/r42/company-git-1.0.0.orbit",
      "size": 8123,
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    }
  }]
}
```

Calculate the size and SHA-256 over the complete archive bytes. Use unique IDs and
digests, at most 100 plugins and HTTPS endpoints without embedded credentials.
The Server sends the optional source bearer token only to the registered origin.
For a different storage origin, use a download URL that needs no source token.
Keep the ZIP and its expanded contents within 2 MiB. Each archive contains
`manifest.json`, `backend.js`, and optionally `frontend/index.html` and `skills/SKILL.md`.
The Server compares the indexed metadata to the package on install.
An index and its checksums are only as trustworthy as the publisher.

## Layout

Create a folder under plugins/ for each connector. Supply plugin.json with `"api": 2`, a unique lowercase id, name, three-part numeric version and one HTTPS origin. A Git connector adds a git object and SKILL.md. A messaging connector declares `message.send`, `message.listen` or both and supplies `"frontend": {"settings":"index.html","size":"medium"}`. The CLI injects a message bridge into the self-contained HTML page. See index.d.ts for the contracts.

### Bundle third-party dependencies

For a module-based backend, put `bundle.json` next to `plugin.json`. Export the
handlers object as the default export of the entry module. For example:

```json
{
  "entry": "backend.js",
  "alias": { "ws": "socket.js" },
  "inject": ["environment.js"]
}
```

Install dependencies from a reviewed lockfile before running `orbit-plugin build`.
The builder resolves static imports with esbuild, including local JavaScript
aliases and injected shims, and emits a single expression in `backend.js`.
Review the dependency licenses and distribute required notices. Native modules,
unresolved imports and additional archive files are unsupported. The worker
has no package loader, network globals or Node built-ins. Adapt SDK transports
to the local APIs below. Keep the complete expanded archive within 2 MiB.

## Catalog display

Declare display metadata in `plugin.json` or pass the same fields to the Git or IM constructor.
The CLI includes them in the archive manifest and derives the registry entry from that manifest.
Change the plugin version when changing its artwork or copy.

```json
{
  "description": "Deliver notifications to a team chat.",
  "descriptionI18n": { "zh-CN": "将通知发送到团队群聊。" },
  "icon": { "size": 24, "paths": [{ "fill": "#2176FF", "d": "M2 3h20v14H9l-5 4v-4H2Z" }] }
}
```

Each field is optional. The display language selects a localized description, with
`description` as the default. Descriptions must contain text and fit in 512 characters.
Supply up to 12 language tags such as `zh-CN`. Icons use a square coordinate system
from 0 to `size` (an integer from 1 to 1024) and one to six filled paths in paint order.
Use `currentColor` or six-digit hex colors. Each `d` holds up to 2048 characters of
SVG path commands and decimal coordinates, starting with a move command.
URLs, SVG markup, styles and event handlers are rejected. See `registry.schema.json`.

## Plugin API v2

The SDK ships `runner.mjs` as the reference Node 24 child process. A package
provides a single JavaScript object expression in `backend.js`. Use method
syntax to access the local SDK. Handlers can return JSON directly or asynchronously.
Use one awaited request at a time within each invocation.

```js
({
  async send({ secret, message, deliveryId }) {
    const result = await this.http({
      method: 'POST', path: '/notify', headers: { authorization: 'Bearer ' + secret },
      body: { id: deliveryId, title: message.title },
    });
    return result.ok === true;
  }
})
```

The parent starts a worker for a connection UUID, multiplexes calls and
can replace it at any time. Every invocation has fresh JavaScript globals.
The SDK performs HTTP requests and approved CLI operations in that child.
A handler has no access to Node imports or the parent process. Use a relative
path on the declared HTTPS origin. Redirects are disabled. Limits include
32 operations per ordinary invocation, 512 during Git collection and 4 MiB per
HTTP response. Throw on incomplete data. Keep credentials out of results,
error messages, events and checkpoints.

### Git and IM

Use `defineGitConnector` and `GitHandlers` for account identity, repository
verification, collection, contextual reads and replies. Verification can return
one opaque `continuation` to let the server recheck repository access between
the initial probe and deeper checks. A Git reply permits one write. Use the
preflight handler for deduplication and reuse the delivery ID.

Use `defineImConnector` and `ImHandlers` for messaging. The settings page
saves public `config` and an optional write-only `secret`. A registry plugin
can provide notifications, subscriptions or both. It needs a settings page
even when it only listens. Orbit checks the methods in `imHandlers` at
installation. Just exporting a function does not give it permission to run.

| Capability | Handler | Result |
| --- | --- | --- |
| `message.send` | `send` | Return `true` after the destination confirms the notification. Reuse `deliveryId` on retry. |
| `message.listen` | `identity`, `listen` | Return a stable account `{id,name}`. Emit one `ready` event and then stream `message` or `invalid` events. |
| `message.reply` | `reply` | Reply to `target` in `chat` with `text`, deduplicating by `uuid`. Return an `ImReceipt`. |
| `message.react` | `react` | React to `target` in `chat`. Return an `ImReceipt`. |
| `message.history` | `history` | Return a page of events, explicit deletions or per-item errors with `more` and an optional cursor. |
| `message.context` | `context` | Return an `ImContext` page for the trigger chat or an explicit unavailable result. |
| `message.attachment` | `attachment` | Return base64 image `bytes` for `chat`, `messageId` and `key`. |
| `chat.list` | `chats` | Return `items` of `{id,name}` and an optional opaque `continuation`. |
| `chat.members` | `members` | Return the same page shape for the selected chat. |

Use `auth.connect` with a sender, a listener or both. Implement `authenticate`
and `identity`. Authentication receives `{config, secret, continuation?, answer?}`.
Return `{state:'verified', account:{id,name}, credential?}` or a bounded
`{state:'pending', continuation, prompt:{text,qr?,input?}}`. The continuation
and optional replacement credential stay on the server. The settings bridge
uses `saveConfig`, `continueAuth(answer?)` and `cancelAuth()`. Only publish
an account after checking its identity. A new identity needs a new connection.

For background maintenance add `session.refresh` and implement `refresh`
and `session`, both returning `{ready:boolean}`. Refresh performs one bounded
step. It never implies `message.listen`. Store provider state in the private
worker directory. Use `storage.compareExchange(key, expected, next)` when
invalidating a context concurrently with refresh. Missing keys compare as null.
The settings bridge offers `session()`, `testDelivery()` and
`receipt(testId, received)` for a saved connection. Import the
`SettingsBridge` type from `@yorkart/orbit-sdk/bridge` to type the injected
`orbit` object. Narrow the save result with `'prompt' in result`. The
display prompt includes `qr_image` when the host rendered a QR payload.
Each authentication step runs in a fresh candidate. Keep intermediate
state in the continuation. Never put credentials in a prompt or public config.

Neither capability grants tools or additional origins. Network calls stay
on the package origin unless a separate trusted host policy explicitly
authorizes HTTPS subdomains. Keep Git and IM in separate packages.

### Package resources

Official IM packages may include a `resources` object in `plugin.json`.
The manifest and both implementation files are covered by the archive digest.
The metadata-only registry cannot grant access. Hosts must check the publisher,
archive, manifest and explicit user approval for that exact package before
provisioning anything. Never accept resources supplied by a UI or a handler.
Private packages can still request the separate `process:exec` rules.

* Declare `domains` and `headers` together for HTTPS subdomains of a declared
  parent of the origin and a restricted list of additional request headers.
* For an official `message.listen` package, `socketDomains: ["example.org"]`
  grants binary WSS to subdomains of that reviewed parent of the API origin.
  It grants no additional HTTP origins. Only an active `listen` invocation
  can call `this.socket`. Await `{action:"open", url}` once, then issue
  `{action:"read", timeout}` (1–60000 ms, Base64 or null on timeout) and
  `{action:"send", bytes}` (Base64). The worker rejects redirects, custom
  headers, credentials in the authority and nonstandard ports. A frame is at
  most 1 MiB. Overflow (128 frames or 4 MiB), cancellation or disconnection
  ends the stream. Let Connector schedule retries after a failure.
* IM requests can specify `response: "json-status"` for `{status,data}`,
  including bounded error details. Sanitize them inside the plugin.
  Only `attachment` may request `response: "bytes"` on a GET. It returns
  `{bytes}` with up to 4 MiB of binary data encoded as Base64. For a
  failed HTTP response or a JSON response, it returns `{status,data}`.
  The runner reads at most 64 KiB of error JSON. Invalid or oversized
  diagnostics produce `data: null`. Sanitize errors inside the plugin.
* A `tool` pins its `binary` basename, numeric `version`, `env` and `targets`.
  Each Node platform-architecture key (for example `linux-x64`) supplies an
  HTTPS `url`, `format` (`tar.gz` or `zip`), archive `sha256` and
  `binarySha256`. The executable is a top-level member with an extra `.exe`
  on Windows. Use tool-specific `PREFIX_CLI_*` variables with `$profile`,
  `$data`, `1` or `0`. Never include credentials or installation scripts.
* `this.tool({args, input?, download?})` runs that executable.
  `this.watch({args, ready})` reads one readiness or event record per call
  during streaming. Handlers cannot choose the executable or environment.

The host-side SDK module `@yorkart/orbit-sdk/resources` exports
`validResources` and `provisionTool`. Serialize provisioning per plugin
in a private directory before activating an upgrade. The SDK checks bounded
downloads and individual executable bytes, rechecks cached files on change
and publishes by atomic rename. Keep credentials and mutable data in the
individual connection's generation. Updating the recipe requires publishing
a new plugin version and reviewing its permissions again.

Treat IDs as opaque strings. A chat is unique within a connection. Message
and topic IDs are unique within their chat and may repeat in other chats.
Use the same IDs and millisecond timestamps in live events and history.
A history item has one outcome, either `{event}`, `{deleted}` or
`{resource,error}`. Omit self messages. Do not emit empty entries.
Emit `ready` within `imReadyTimeoutMs` (60 seconds) of listener startup.
Heartbeat responses do not extend this deadline. List authorized image keys in `images`. Include
`chat_id` on every context row. A listener can emit
`await this.emit({ type: 'ready' })` followed by
`await this.emit({ type: 'message', message })`. Keep the listener running
until cancelled. Orbit shares that stream by connection UUID and tracks
each namespace's delivery separately. Event writes do not receive business
acknowledgements. Store protocol cursors separately from consumer progress.

Import `isImMessage` and `isImEvent` from `@yorkart/orbit-sdk/im-events`
in a bundled plugin. Use the same predicates at the host boundary. A message
has nonempty IDs for the message, chat and sender, a finite timestamp in the
JavaScript Date range and the fields defined by `ImMessage`. IDs are limited
to `maxImIdLength` (512) and images to `maxImImages` (256) unique IDs.
An invalid live message produces an `invalid` event without entering the inbox.

### Connection storage

Use `this.cache.get/set/delete` for ephemeral provider tokens. A connection
worker keeps at most 32 entries (32 KiB each). Replacement of the worker or
credential discards the cache. Apply the provider expiry and bypass cached
tokens during identity checks. Pass the previously read value as the second
argument to `cache.delete(key, expected)` to avoid clearing a concurrent
refresh. The comparison uses the JSON representation. Never expose token
values in a result.

`this.storage` and `this.secrets` each implement `get`, `set`, `delete` and
`list` for JSON values. A missing key returns `null`. Keys contain at most
120 ASCII letters, digits, periods, hyphens or underscores and begin with a
letter or digit. Each value is limited to 1 MiB. The runner writes private
files atomically below the assigned UUID directory. Secrets have a separate
key space. They are plaintext files protected by filesystem permissions.
There is no cross-key transaction. Serialize read-modify-write operations.
When Orbit saves an IM listener, `identity` runs in a separate worker with
a private snapshot. Saving publishes that snapshot with the selected identity
and credential revision. A rejected save, an explicit verification or a
listener startup probe discards its writes. If the active worker changes
the snapshot during a save, retry the save against the new state.
Settings methods run in a separate preview worker without stored credentials.
Use storage for connection state shared by all namespaces. Consumer offsets
and business acknowledgements belong to the server. Metadata, settings
previews and unbound calls cannot access connection storage.

### Wire protocol

Use one JSON object per line over private stdin and stdout. Only the parent
initiates operations. It never accepts a request to run a command, perform
network I/O or access a file. The runner accepts these stdin frames.

| Method | Input |
| --- | --- |
| `initialize` | ID 0, `params` with `api: 2`, `handlers` and optional storage `root` |
| `invoke` | Positive integer ID and `params` with `name`, `input` and optional host-selected `policy` |
| `cancel` | `params.call` selects a pending call |
| `ping` | ID −1, returns resident bytes |
| `shutdown` | Exits the worker |

Stdout frames carry the call ID. A `result` or sanitized `error` terminates
the call. An `event` carries an increasing `sequence` starting at one and a
`value`. Calls may interleave. See `CommandFrame` and `OutputFrame`.
Frames are limited to 8 MiB. Every `listen` stream with UUID storage uses
the same private `inbox/`, including HTTP listeners. Changing a WSS grant
does not change replay. The worker validates and persists each message
before `emit` returns. Await that step before acknowledging the provider.
The inbox holds 128 messages of up to 1 MiB each. A full inbox fails the
stream before provider ACK. After `ready`, the runner replays outstanding
receipts in order. Malformed records move to at most eight private
`.invalid-*` slots and generate a diagnostic without exposing the payload.
Storage and admission failures leave valid messages available for retry.

The parent processes frames in order. Record the receipt and the pending
delivery together for each selected scope, including scopes still preparing.
Recheck authorization before consumption. On any admission failure stop
the stream and retain the shared record. After durable handoff, call
`acknowledge(root, receipt)` from `@yorkart/orbit-sdk/storage` with the
host-selected generation and runner-supplied receipt. No reverse RPC is
needed. Consumers deduplicate by stable message identity and acknowledge
their own deliveries only after business commit.

Ordinary calls have deadlines. Streams use cancellation and heartbeat
monitoring. A crash fails outstanding calls and the next authorized call can
start a fresh worker. An interrupted write may already have succeeded. Never
replay one blindly. Use trusted publishers and commands. The process boundary
contains crashes and is insufficient for executing hostile native code.
Use the `orbit.connect.v2` settings bridge. Rebuild packages with this SDK. It writes `runtime: "worker"` in the archive manifest. Older archives are rejected.

## Local programs

Declare optional `permissions` at the top level of plugin.json or pass them to
`defineConnector` or `defineGitConnector`. The verified manifest carries the rules.
The registry index stays unchanged. Each permission can include a nonblank
`description` of up to 512 characters. Orbit displays it alongside each argument
rule in that permission. Use separate entries for different purposes, as in this
example with the fictional `forge-cli` program.

```json
{
  "permissions": [
    {
      "kind": "process:exec",
      "command": "forge-cli",
      "description": "Identify the signed-in account.",
      "args": [["user", "view"]]
    },
    {
      "kind": "process:exec",
      "command": "forge-cli",
      "description": "List merge requests for the selected repository.",
      "args": [["mr", "list", "*"]]
    }
  ]
}
```

Each array is an independently approved argv rule. Matching is case-sensitive, one
string per argument. Only a standalone final `"*"` matches zero or more trailing
arguments. The example permits `["user", "view"]` exactly. The second rule permits
`["mr", "list", "--page", "2"]` and any other suffix after those two arguments.
There is no shell parsing or runtime substitution. Avoid variable suffixes when a
different option would change the intended operation.

```js
const rows = await this.exec({
  kind: "process:exec",
  command: "forge-cli",
  args: ["mr", "list", "--page", String(page)]
});
```

Use only in Git handlers with I/O or in message delivery. The executable runs as
the Orbit Server user with limited environment variables, closed stdin and a
10-second timeout. Return one JSON value on stdout (up to 2 MiB). Never pass or
print credentials. Commands must be simple program names. Paths, shell interpreters,
extra request fields and unapproved argument arrays are rejected.

For Git identity supplied by the plugin, use `"authentication": "plugin"` inside
`git` in plugin.json, or the `authentication` option of `defineGitConnector`. Use
`GitHandlers<'plugin'>` for the token-free handler signatures. Return
`{id: String(user.id), login: user.login}` from `identity`. The default remains
`"token"`. Server rechecks the account before sending queued replies and discards
unsent replies from a previous account revision, even after switching back. Tools using
mutable global logins should bind the command to a stable account when possible.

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
Use a new ID for incompatible changes. Host checks for publisher ownership,
resource approvals and connection permissions still apply. A plugin may drop
tool or network resources while preserving all business operations. Review
each new archive's requested privileges independently and retire old tool
files only after successful publication.

Stop old operations at publication. Retain per-connection data and per-consumer
acknowledgements. Discard incompatible page continuations when a version changes.

## Git workbench

Set `git.workbench` to true to declare `git.read`. Implement all five operations in
`GitWorkbench`. The host sends a normalized repository, verified identity and
connection-scoped authentication. It retains local paths, remote credentials
and branch discovery. `listPullRequests` lists the current user's reviews,
`pullRequest` supplies checks and discussions, and `pullRequestDiff` verifies the
requested file against the review and reads the pinned revisions. Use
`this.decodeFile` for bounded base64 file content. `repositoryInfo` returns
the project avatar and `commitLinks` resolves a full commit ID.

Declare `issuePath` with the issues feature. Its path is independent of
`reviewPath`. Use `preserveCase` for case-sensitive repository identities.
Changes to resource paths, normalization and token headers require a new ID.
Removing workbench access is an incompatible upgrade.

## Git connector

The CLI calls `defineGitConnector` for a manifest like this one.

```json
{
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
- In pollIntake, use `await this.publish({publish: events, checkpoint: cursor})` after each completed unit of work. A checkpoint is an opaque nonempty string of at most 1024 characters identifying the next unread item in the current repository window. Orbit may stop at any checkpoint and resume with the same since and until plus the saved continuation. Include nested pagination state when applicable. Return the remaining event array only when the whole window is complete. Keep the cursor free of credentials. Increment the plugin version when changing cursor formats.
- Implement the pure `decodeHttp` hook to interpret service-specific pagination, permissions, optional resources and unavailable checks. It receives bounded HTTP metadata inside the worker. The transport enforces the origin, redirects, write restrictions and timeouts. A Git plugin may declare a dedicated `tokenHeader` ending in `-token`.
- Enable git.replies and implement reply to send comments. Supply address on events and use the provided marker for deduplication. POST is available only inside reply. The preflight feature adds prepareReply for read-only deduplication before the account and repository are rechecked. Return sent, gone or a plan with path and optional inline status. The plan is passed to reply.
- Optional features include issues, checks, inline-reply and markdown-mentions. The context feature adds read and five metadata handlers listed in GitHandlers. Metadata handlers cannot request I/O.

See the GitHub and GitLab packages in orbit-plugins for full examples. Use a unique ID for an enterprise instance, update its service origins and skill, and build it in a private registry.

## Messaging

Notification handlers receive `{message, deliveryId, config, secret}`. Return true only on confirmed delivery. ui_NAME methods receive `{input, config}` without stored credentials. Settings call window.orbit.ready(), getContext(), getConfig(), setDirty(boolean), invoke(name, input), saveConfig(value, revision, secret) and close(). All calls return promises. Save returns `{id, revision}`. Omit the secret to preserve it. Store credentials in the secret field because the settings page can read value.
