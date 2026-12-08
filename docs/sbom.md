# Software bills of materials

Every release publishes an SBOM for each artifact it ships, in CycloneDX 1.6 JSON and SPDX JSON. Each SBOM is signed and bound to its artifact through a GitHub attestation, along with build provenance.

| Artifact | SBOMs | Covers |
|---|---|---|
| `slurm-view-<tag>.tar.gz` (OOD app) | `slurm-view-<tag>.cdx.json`, `.spdx.json` | Server runtime npm packages from `package-lock.json`, and every package Vite bundled into the web client |
| `slurm-view-rpc.sif` (Apptainer image) | `slurm-view-rpc.sif.cdx.json`, `.spdx.json` | Rust crates in `rpc` and `client`, and every Alpine package whose files the image ships: Valkey, PostgreSQL 18, musl and each copied library |

## How they are produced

- **Web client.** The client's libraries are devDependencies, because Vite bundles them. An npm-level SBOM would miss them, or would include test tooling as well. `rollup-plugin-sbom` in `vite.config.mts` records exactly the modules in the bundle, in `dist/client/.sbom/client.cdx.json`. The server does not serve that directory.
- **Release tarball.** The release workflow installs the release tree with `npm ci --omit=dev` and scans it with [Syft](https://github.com/anchore/syft). Syft reads the runtime packages from the lock file and imports the client SBOM.
- **Rust binaries.** The image builds `rpc` and `client` with [`cargo auditable`](https://github.com/rust-secure-code/cargo-auditable), which embeds the crate list in each binary. Any SBOM tool or scanner can read it from the binary itself.
- **Apptainer image.** The build copies Valkey and PostgreSQL out of Alpine, then removes the packages. Before removal it keeps the package-database entries for exactly the packages it ships, at `/opt/slurm-view/pkg/lib/apk/db/installed`. Syft then scans `/opt/slurm-view` and stores the SBOMs in the image at `/opt/slurm-view/share/sbom.{cdx,spdx}.json`. The build fails if PostgreSQL, Valkey, musl or the main Rust crates are missing from the result.

Slurm, glibc, Perl and munge come from the host at run time, so no SBOM lists them. They are requirements of the deployment, not contents of the artifacts.

## Verify

With the [GitHub CLI](https://cli.github.com/), check that an artifact was built by this repository's release workflow:

```sh
gh attestation verify slurm-view-v1.2.0.tar.gz --repo Anish-Chanda/slurm-view
```

Check its SBOM attestation, and print the attested SBOM:

```sh
gh attestation verify slurm-view-rpc.sif --repo Anish-Chanda/slurm-view \
  --predicate-type https://cyclonedx.org/bom --format json \
  | jq '.[0].verificationResult.statement.predicate'
```

The image also carries its SBOM:

```sh
apptainer exec -B /usr:/usr:ro slurm-view-rpc.sif cat /opt/slurm-view/share/sbom.cdx.json
```

## Scan

CI scans both SBOMs with [Grype](https://github.com/anchore/grype) on every image build and release. It fails on high or critical vulnerabilities that already have a fix. To scan a release yourself:

```sh
grype sbom:slurm-view-v1.2.0.cdx.json
grype sbom:slurm-view-rpc.sif.cdx.json --distro alpine:3.24
```

The image has no OS release file of its own, so `--distro` tells Grype which Alpine release its packages come from. Use the Alpine version in `src/rpc/apptainer/slurm-view-rpc.def`.
