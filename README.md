# File Lost Alarmer

[中文](README_zh_CN.md)

After SiYuan finishes a built-in sync, this plugin compares the latest repository snapshots. When it finds deleted files or missing assets, it shows a prompt so you can check whether the deletion was accidental.

## What it checks

The plugin runs when each sync ends and compares the two most recent snapshots against the current asset state:

- Number of missing assets
- Deletions of `.sy`, `.png` and `.jpg` files between the two snapshots
- Deletions of critical files (`.sy` files and assets)
- Deletions of third-party files (plugins, widgets, and so on)

You get a comparison dialog when any count exceeds the threshold you configured. You can also click the box icon in the top bar to run a check at any time.

A manual check also looks at one more thing: whether a document was heavily deleted or edited between the two most recent snapshots. The plugin first finds documents whose content changed, then compares each one's body and lists the counts of deleted, modified and moved blocks in a table. This part runs only on manual checks because it makes extra kernel requests and takes longer. Its two thresholds, deleted blocks and modified blocks, can be adjusted in settings.

## Choosing an action

The comparison dialog offers three buttons. Pick the one that matches what you want to do:

- **Ignore**: Remember this result. The same snapshot pair will not prompt you again.
- **Remind me next time**: Close the dialog without remembering anything. If the next sync still finds deletions, it will prompt again.
- **Open file history to compare**: Open SiYuan's Data History on the Data Snapshots tab so you can inspect the deletion details yourself.

Checks triggered from the top bar always show the dialog, even for an ignored snapshot pair.

## Install and configure

Install from the marketplace and enable it. The default threshold is 50. Open `Settings → Marketplace → Downloaded → Plugins → File Lost Alarmer → Settings` to adjust the thresholds or to show a summary dialog after every sync. Settings from version 0.1.x are migrated automatically.

## Limitations

The plugin relies on SiYuan's built-in snapshot APIs, so it only works with the built-in sync enabled. With too few snapshots, stale snapshot data, or an older file overwriting a newer one, the check may miss the change. Document content change detection uses the kernel's document version diff API; older kernels do not have it, in which case this part is skipped without affecting the other checks. Treat the result as a hint and confirm deletions yourself.

## Feedback

Report issues on the [GitHub repository](https://github.com/OpaqueGlass/syplugin-fileLostAlarmer). If GitHub is not reachable, use [this form](https://wj.qq.com/s2/12395364/b69f/).

## References

| Project | Role |
| ------- | ---- |
| [syplugin-template-my](https://github.com/OpaqueGlass/syplugin-my-plugin-template) | Vite + Vue plugin framework |
| [siyuan-plugin-uni-helper](https://github.com/OpaqueGlass/siyuan-plugin-uni-helper) | Settings panel, logging and API wrappers |
