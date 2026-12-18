# Orbit SDK

Use Node 24. Run `npm ci --ignore-scripts`, `npm test` and `npm pack` in this checkout.
Install the resulting tarball in the project that maintains your connector sources.

## Build and distribute

```sh
npm install --no-save --ignore-scripts /path/to/yorkart-orbit-sdk-0.2.0.tgz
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
  "schemaVersion": 1,
  "name": "Internal plugins",
  "version": "r42",
  "plugins": [{
    "api": 1,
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

Create a folder under plugins/ for each connector. Supply plugin.json with a unique lowercase id, name, three-part numeric version and one HTTPS origin. A Git connector adds a git object and SKILL.md. A messaging connector needs `"capabilities": ["message.send"]` and `"frontend": {"settings":"index.html","size":"medium"}`. The CLI injects a message bridge into the self-contained HTML page. See index.d.ts for the contracts.

backend.js contains a single JavaScript object expression without imports or a trailing semicolon. Each invocation runs in a fresh QuickJS context with JSON input. Generator methods yield requests such as `{path: '/user', headers: {authorization: 'Bearer ' + token}}` and receive parsed JSON responses. Requests must stay on the declared HTTPS origin. Redirects are disabled. An invocation allows 32 operations or 512 for polling, up to 30 seconds and 2 MiB per response. Throw on incomplete data to preserve the polling cursor. Never return credentials in errors, results or UI actions.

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
const rows = yield {
  kind: "process:exec",
  command: "forge-cli",
  args: ["mr", "list", "--page", String(page)]
}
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

## Default Git connector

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

Orbit handles the namespace token dialog, repository selection, matching, authorization, scheduling, cursors, deduplication and binding. Reviews use `/{repository}/{reviewPath}/{number}` on git.webOrigin or the API origin. Handlers read `this.platform.id` and `this.platform.webOrigin`. The defaults are PR, pull, nested repository paths and the artifact kind `<id>.review`. Use layout owner to require two path segments.

- Implement identity, verify, facts, pollIntake and pollPull. Return a stable account ID and login. Verify returns true or an access report for each repository.
- Return an event array or yield batches with `{publish: events, next: page}` and return any remaining events. Use stable native IDs and timestamps. Ignore the configured account. For pollPull, resume a partial follow with the supplied continuation.
- In pollIntake, yield `{publish: events, checkpoint: cursor}` after each completed unit of work. A checkpoint is an opaque nonempty string of at most 1024 characters identifying the next unread item in the current repository window. Orbit may stop at any checkpoint and resume with the same since and until plus the saved continuation. Include nested pagination state when applicable. Return the remaining event array only when the whole window is complete. Keep the cursor free of credentials. Increment the plugin version when changing cursor formats.
- Set response to page to receive `{data, next}` with X-Next-Page, optional to receive null for 404 and 410, or checks to handle restricted CI access. Set permissionsHeader for a provider's endpoint permissions header. Rate limits remain retryable.
- Enable git.replies and implement reply to send comments. Supply address on events and use the provided marker for deduplication. POST is available only inside reply. The preflight feature adds prepareReply for read-only deduplication before the account and repository are rechecked. Return sent, gone or a plan with path and optional inline status. The plan is passed to reply.
- Optional features include issues, checks, inline-reply and markdown-mentions. The context feature adds read and six synchronous metadata handlers listed in GitHandlers. Metadata handlers cannot yield I/O.

See the GitHub and GitLab packages in orbit-plugins for full examples. Use a unique ID for an enterprise instance, update its service origins and skill, and build it in a private registry.

## Messaging

Message handlers receive `{message, deliveryId, config, secret}`. Return true only on confirmed delivery. ui_NAME methods receive `{input, config}` without stored credentials. Settings call window.orbit.ready(), getContext(), getConfig(), setDirty(boolean), invoke(name, input), saveConfig(value, revision, secret) and close(). All calls return promises. Save returns `{id, revision}`. Omit the secret to preserve it. Store credentials in the secret field because the settings page can read value.
