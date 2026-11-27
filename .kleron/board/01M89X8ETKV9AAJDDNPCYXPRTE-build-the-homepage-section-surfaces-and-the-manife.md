---
taskId: 01M89X8ETKV9AAJDDNPCYXPRTE
title: Build the homepage section surfaces and the manifesto band
status: in-progress
priority: high
labels:
  - kleron-site
  - design
  - layout
workstream: WS39
workstreamId: WS39-5
dependsOn:
  - 01M89X7WPFAG46NS63RCQM46Q0
effort: medium
order: 0
created: '2026-11-25T17:50:05.648Z'
updated: '2026-11-25T18:49:16.748Z'
---
Repo: **kleron-site**.

## Outcome

The homepage alternates surfaces on purpose, as in the section table of [[homepage-direction]]: page, warm paper, full-bleed primary (amber), dark for product stages, and primary-tinted for the CTA. The manifesto band ("Keep your craft.") is built on it.

## Scope

- A small set of section wrappers or surface classes (`page`, `paper`, `primary`, `stage`, `cta`) built on the existing `--kl-*` and Nuxt UI tokens, not one-off colours per section
- **Dark is reserved for "you're looking at the app".** In light mode, paper becomes the default page and product stages use light captures
- Manifesto band: type only, full-bleed amber, readable contrast in both modes

## Acceptance criteria

- Surfaces match the table in both colour modes
- Text on every surface meets WCAG AA contrast
- No eyebrow labels anywhere
