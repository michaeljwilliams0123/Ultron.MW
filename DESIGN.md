---
name: Ultron operational workspace
description: Evidence-first owner-operated workspace
colors:
  primary: "#11695e"
  canvas: "#f5f7f5"
  surface: "#ffffff"
  ink: "#182a2b"
  muted: "#657675"
  line: "#dbe3df"
  selection: "#e5f2ed"
  sidebar: "#182b2a"
  sidebar-text: "#c8d7d2"
typography:
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    lineHeight: 1.6
  heading:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 750
    lineHeight: 1.25
rounded:
  control: "8px"
  panel: "12px"
spacing:
  compact: "8px"
  regular: "16px"
  section: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "10px 15px"
---
## Overview
This document records the implemented shared workspace shell in `cloud/hatchable/public/workspace-shell.css`. It supplements, not replaces, [ULTRON-DESIGN.md](docs/design/ULTRON-DESIGN.md), whose broader screen contracts and release acceptance remain authoritative. The legacy GitHub Pages console has its own older styling; no claim of full visual parity is made.

## Colors
One restrained teal action accent. Use neutral text for registered or configured state, explicit uncertainty language for unavailable evidence, and verified status only for independent readback. The implemented muted token must be checked for contrast against its actual background before use in small text.

## Typography
System sans-serif, monospace for hashes and exact source identifiers. Avoid external fonts. Wrap long identifiers and allow local scrolling for logs.

## Layout
One canonical Hatchable workspace, not another application. Existing shell rail is 252px and header 68px. The responsive drawer, safe areas and narrow viewport requirements remain in the incumbent design contract. Keep the task composer and next actionable blocker prominent.

## Shapes
Eight-pixel controls, twelve-pixel panels; 44px mobile targets. Focus outline in the shared shell is 3px #58b3a2 with 3px offset. Preserve native form semantics.

## Components
Executor identity: label and stable author ID, historical enrollment separately from current account verification. Evidence sequence: request, admission, actual event, claim, completion, independent acceptance. Do not indicate successful completion from CI or a GitHub notification. See [PR #707](https://github.com/michaeljwilliams0123/Ultron.MW/pull/707) for the operating contract.
Prototype variants are isolated in [the prototype branch](https://github.com/michaeljwilliams0123/Ultron.MW/blob/4f0278f714735535d3864f501bccd6a4af2f629f/docs/design/prototypes/codex-executor-panel.html). No prototype is a production control.

## Do's and Don'ts
Preserve exact-SHA, scope, authority, signed approval, and replay fences. Distinguish unavailable from negative evidence. Never infer account authentication from an alias, GitHub actor, or route fingerprint. No duplicate listener, auto-replay, credentials in UI, additional paid infrastructure, or fabricated live data.
