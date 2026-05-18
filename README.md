# Reading Source Sync Highlight

When you select text in Obsidian reading view, this plugin highlights the matching text in an open source/editing pane for the same Markdown file.

## Usage

1. Open the same note in two panes.
2. Set one pane to Reading view.
3. Set the other pane to Editing view, preferably Source mode.
4. Select text in the Reading view pane.

The plugin searches the matching Markdown source and highlights it in the editing pane without taking focus away from the reading pane.

## Current Scope

- Best for normal prose, headings, list items, links, bold text, and inline code.
- If the same selected text appears multiple times, the plugin prefers the current rendered section when Obsidian exposes line information.
- Complex rendered content such as tables, embeds, footnotes, math, or plugin-generated blocks may fall back to whole-file text matching.

## Privacy and Permissions

This plugin runs entirely inside Obsidian. It does not use the network, call external services, modify files, read files outside the active vault, or store user data.

## Build

```bash
npm install
npm run build
```

Copy or symlink this folder into your vault's `.obsidian/plugins/reading-source-sync-highlight` directory, then enable the plugin in Obsidian.
