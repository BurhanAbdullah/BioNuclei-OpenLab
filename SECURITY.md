# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it, and what an attacker could do with it. Please do not include real patient or user images.

You should get a first reply within 7 days. We will agree a disclosure date with you, normally within 90 days, and credit you unless you prefer not to be named.

## Scope

- The Image Studio and site at `burhanabdullah.github.io/BioNuclei-OpenLab`
- The analysis API on Render
- The `bionuclei` Python package, CLI and released checkpoints
- This repository's CI workflows

Out of scope: denial of service by sheer volume, findings that need a compromised user device, and reports from automated scanners without a demonstrated impact.

## Supported versions

Only the current `main` branch and the latest released checkpoint receive security fixes.

## What we already do

See `docs/THREAT_MODEL.md` for the threats we consider and the control and test for each.

## Independent testing

No independent security test has been done yet. Before any paid or heavily advertised launch we recommend an external web application penetration test. Published pricing guides give a typical range of USD 5,000 to 30,000 for one web application, depending on scope (for example Beagle Security and Synack pricing guides, consulted 6 December 2026). Get at least two quotes.
