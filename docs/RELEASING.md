# Releasing

A release is a git tag `vMAJOR.MINOR.PATCH` (semantic versioning). The package version comes from the tag (setuptools-scm). Without a tag, builds get a development version, and without git history they fall back to 0.1.0.

## One-time setup (maintainer)

1. On pypi.org, under your account, add a **pending trusted publisher** for project `bionuclei`: owner `BurhanAbdullah`, repository `BioNuclei-OpenLab` (renamed from BioNuclei-DomainRobust in December 2026), workflow `release.yml`, environment `pypi`. No token is created or stored.
2. On GitHub, create the environment `pypi` (Settings, Environments). Adding yourself as a required reviewer makes every PyPI upload wait for your click.

## Each release

1. Update `CHANGELOG.md` (planned in M6) and check `docs/LIMITATIONS.md`.
2. Tag and push: `git tag v0.1.0 && git push origin v0.1.0`.
3. The Release workflow builds the sdist and wheel, checks them, installs the wheel on Linux, macOS and Windows and runs `bionuclei doctor` and `bionuclei demo`, attests build provenance, creates a GitHub release with the files, `SHA256SUMS.txt` and an SPDX SBOM, then publishes to PyPI.

## Verifying a release

```bash
sha256sum -c SHA256SUMS.txt
gh attestation verify bionuclei-0.1.0-py3-none-any.whl --repo BurhanAbdullah/BioNuclei-OpenLab
```

## conda-forge

A draft recipe is in `packaging/conda-forge/meta.yaml`. Submit it to conda-forge/staged-recipes after the first PyPI release, with the sdist's SHA-256 filled in.
