---
name: upstream-sync
description: Check pinned upstream sources and provider APIs for changes that a connector should follow.
---

# Upstream sync

## Monthly

1. For each source in `registry/provenance.json`, compare the pinned revision with the current one, only in the files that were used:
   `git log <revision>..HEAD -- <path>`
2. Read each change for new statuses, hosts, signature rules or fixed bugs. Ignore refactoring.
3. Read the provider's changelog and deprecation notices.
4. Where something applies: write the failing test, port the change, update the revision and the `reviewed` date.
5. Check that the licence has not changed.

## Rules

- One provider per pull request.
- Moving the revision without reading the changes is worse than leaving it.
