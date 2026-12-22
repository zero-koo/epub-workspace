# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to what this repo's issue tracker uses (the `epub-workspace` project in the zk-note app, see `issue-tracker.md`). Labels are tags on the task.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | no tag, see below    | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding tag from this table.

Edit the right-hand column to match whatever vocabulary you actually use.

## Status that goes with a role

- `needs-triage` and `needs-info`: set the status to `draft`, because `todo` means ready to start.
- `ready-for-agent` and `ready-for-human`: set the status to `todo`.
- `wontfix`: comment with the reason, remove the old role's tag, then set the status to `canceled` with `"closedReason": "not_planned"`.

A ticket carries one role at a time, so remove the old role's tag when you add a new one.

## Category roles

`/triage` also gives each ticket a category. Set it in the task's `kind` field, not as a tag. For the skill's `enhancement`, set `kind` to `feature`. For `bug`, set it to `bug`.

## Tags need no setup

The app takes any tag you write, so copy the strings from the table exactly. The labels with the same names on GitHub are left over from before the move. Do not use them.
