# Issue tracker: zk-note

Tickets and specs for this repo are tasks in the `epub-workspace` project of the zk-note app. Refer to a ticket as `epub-workspace#<number>`. Pull requests stay on GitHub (`zero-koo/epub-workspace`). Do not create GitHub issues.

## Call the app

The app is an MCP server at `https://dependable-dragon-182.convex.site/mcp` (Streamable HTTP, JSON-RPC over POST). The bearer token is in `~/.config/zk-note/token`. Never print the token, and never write it in a command, a document, or a commit.

Define these functions in bash or zsh. They pass the token to `curl` through a file descriptor, so the token appears in neither the process arguments nor the output. Do not add `curl -v` or run them under `set -x`, because both print the token.

```sh
zk_rpc() {
	jq -n --arg method "$1" --argjson params "$2" \
		'{jsonrpc: "2.0", id: 1, method: $method, params: $params}' |
	curl -sS --fail-with-body https://dependable-dragon-182.convex.site/mcp \
		-H @<(printf 'Authorization: Bearer %s' "$(cat ~/.config/zk-note/token)") \
		-H 'Content-Type: application/json' --data-binary @- |
	jq -e 'if .error then error(.error.message)
		elif .result.isError then error(.result.content[0].text)
		else .result end'
}
zk_note() {
	zk_rpc tools/call "$(jq -n --arg tool "$1" --argjson args "$2" '{name: $tool, arguments: $args}')" |
	jq -e .structuredContent
}
```

`zk_note <tool> '<arguments as JSON>'` prints the result as JSON. If the call fails, it prints the reason to stderr and exits with a nonzero code. The tools are `create_task`, `find_tasks`, `get_task`, `update_task`, `delete_task`, `comment_task`, and `list_projects`. To see their exact arguments:

```sh
zk_rpc tools/list '{}' | jq '.tools[] | {name, description, inputSchema}'
```

## Conventions

- **Create a ticket**: `create_task` with `project`. `status` defaults to `todo`. Build multi-line text with `jq`, as below.
- **Read a ticket**: `zk_note get_task '{"task": "epub-workspace#3"}'`. The result has the detail, tags, parent, children, blockers, links, and `timeline`, which holds the comments and status changes. A null `author` in `timeline` is the owner. A name is the API token of an agent.
- **List tickets**: `zk_note find_tasks '{"project": "epub-workspace", "limit": 200}'`. This leaves out `done` and `canceled` tickets unless you pass `status` or `"includeClosed": true`. Results come newest number first. There is no tag filter, so filter the result with `jq`.
- **Comment**: `zk_note comment_task '{"task": "epub-workspace#3", "body": "..."}'`.
- **Add or remove a label**: labels are tags. `update_task` with `tags` replaces every tag, so read the current tags first.
- **Change the detail**: use `appendDetail` to add text. `detail` replaces everything, including formatting that `get_task` does not show. The app refuses it when the old detail holds attachments, images, links with their own text, or checkboxes.
- **Close**: `zk_note update_task '{"task": "epub-workspace#3", "status": "done"}'`. To close a ticket without doing it, set `"status": "canceled"` with `"closedReason": "not_planned"`, or with `"closedReason": "duplicate"` and `"duplicateOf": "epub-workspace#2"`. If the closure needs an explanation, comment first.
- **Delete**: `delete_task` moves a task to the trash. Cancel a ticket instead, unless the owner asks you to delete it.

Write the detail as plain text, one paragraph a line.

Create a ticket that waits on another ticket:

```sh
detail=$(mktemp)
cat > "$detail" <<'DETAIL'
What to build

The end-to-end behaviour this ticket makes work.
DETAIL
zk_note create_task "$(jq -n --rawfile detail "$detail" '{project: "epub-workspace", title: "...",
	detail: $detail, tags: ["ready-for-agent"], blockedBy: ["epub-workspace#3"]}')"
```

List the open tickets that carry a tag:

```sh
zk_note find_tasks '{"project": "epub-workspace", "limit": 200}' |
	jq -r '.tasks[] | select(.tags | index("ready-for-agent")) | "\(.ref) \(.status) \(.title)"'
```

List the open tickets that have no tag, oldest first:

```sh
zk_note find_tasks '{"project": "epub-workspace", "limit": 200}' |
	jq -r '.tasks | sort_by(.number)[] | select(.tags == []) | "\(.ref) \(.title)"'
```

Move a ticket from `needs-triage` to `ready-for-agent`, with the status that goes with it, and keep its other tags:

```sh
ref=epub-workspace#3
zk_note update_task "$(zk_note get_task "{\"task\": \"$ref\"}" |
	jq '{task: .ref, status: "todo", tags: (.tags - ["needs-triage"] + ["ready-for-agent"] | unique)}')"
```

## Statuses

| Status        | Meaning                                       |
| ------------- | --------------------------------------------- |
| `draft`       | Not ready to start                            |
| `todo`        | Ready to start once its blockers are closed   |
| `in_progress` | Someone is working on it                      |
| `in_review`   | Its pull request is open                      |
| `done`        | Finished                                      |
| `canceled`    | Closed without being done                     |

`triage-labels.md` says which tag and status each triage role takes.

## Acceptance criteria, blockers, and parents

**Acceptance criteria.** Make each criterion a child task of the ticket, not a checkbox in the detail. Set `parent` and leave out `project`, so that the criterion takes no ticket number:

```sh
zk_note create_task '{"title": "...", "parent": "epub-workspace#3"}'
```

A criterion has no number, so its `ref` is its id. List a ticket's criteria with `get_task` on the ticket, under `children`. When you have verified one, set it to `done` by that id.

**Blockers.** Pass `blockedBy` to `create_task`, or `addBlockers` and `removeBlockers` to `update_task`. In `get_task`, `blocked` says whether the ticket still waits, and `blockers` lists what it waits on. Do not write a "Blocked by" section in the detail.

**Parent tickets.** A ticket that belongs to a larger ticket takes both `parent` and `project`, because it needs its own number.

## Pull requests

Merging a pull request does not close its ticket. Do these steps yourself:

1. Write `epub-workspace#<number>` in the pull request body. Do not write `Closes #<number>`, because GitHub reads that number as one of its own.
2. Add the pull request URL to the ticket's `links`, and set the status to `in_review`. `links` replaces every link, so keep the current ones:

	```sh
	ref=epub-workspace#3
	pr=https://github.com/zero-koo/epub-workspace/pull/99
	zk_note update_task "$(zk_note get_task "{\"task\": \"$ref\"}" |
		jq --arg pr "$pr" '{task: .ref, status: "in_review", links: (.links + [{url: $pr, title: "PR"}])}')"
	```

3. After the merge, set the ticket to `done`.

## Ticket numbers and GitHub numbers

The open GitHub issues moved to the app on 2026-12-22. Tickets 2 to 12 have the same number in both places. Later numbers are unrelated, so `epub-workspace#13` in the app is not `#13` on GitHub.

A bare `#<number>` in a document, a commit, or a ticket's detail is a GitHub number. Leave it as it is. To look it up, run `gh pr view <number>`, then `gh issue view <number>` if that finds nothing. An issue that moved has a comment with its app ticket.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(`/triage` reads this flag.)_

`/triage` works on app tickets only and leaves pull requests alone.

## When a skill says "publish to the issue tracker"

Create a task in the `epub-workspace` project.

## When a skill says "fetch the relevant ticket"

Run `zk_note get_task '{"task": "epub-workspace#<number>"}'`.

## Wayfinding operations

Used by `/wayfinder`. The **map** is one ticket, and its **child** tickets are the tickets to resolve.

- **Map**: a ticket with the tag `wayfinder:map`. Its detail holds the Destination, Notes, Decisions so far, Not yet specified, and Out of scope sections. Where the skill's template links a ticket, write its title and `epub-workspace#<number>`.
- **Child ticket**: `create_task` with `"project": "epub-workspace"`, `"parent": "<map ref>"`, and the tag `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`).
- **Blocking**: once the tickets exist, add the edges with `update_task` and `addBlockers`.
- **Frontier query**: the map's children that are `todo` and not blocked. The first one listed wins. The app has no assignee, so a ticket in `in_progress` is a claimed one.

	```sh
	map=epub-workspace#3
	zk_note get_task "{\"task\": \"$map\"}" |
		jq -r '.children[] | select(.status == "todo" and (.deleted | not)) | .id' |
		while read -r id; do
			zk_note get_task "{\"task\": \"$id\"}" | jq -r 'select(.blocked | not) | "\(.ref) \(.title)"'
		done
	```

- **Claim**: set the ticket to `in_progress`. This is the session's first write.
- **Resolve**: post the answer with `comment_task`, set the ticket to `done`, then update the map's Decisions so far. To put the new line inside that section, read the map's detail, edit it, and write it back with `detail`. If the owner has formatted the detail in the app, or the app refuses the replacement, use `appendDetail`.
- **Rule out of scope**: set the ticket to `canceled` with `"closedReason": "not_planned"`, then add a line to the map's Out of scope section.
