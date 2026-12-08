## Installation

```bash
VERSION="{{TAG}}"

wget "https://github.com/Anish-Chanda/slurm-view/releases/download/${VERSION}/slurm-view-${VERSION}.tar.gz"
wget "https://github.com/Anish-Chanda/slurm-view/releases/download/${VERSION}/slurm-view-${VERSION}.tar.gz.sha256"

sha256sum -c "slurm-view-${VERSION}.tar.gz.sha256"

tar -xzf "slurm-view-${VERSION}.tar.gz"
cd "slurm-view-${VERSION}"

npm ci --omit=dev
```

The release archive contains the prebuilt server and web client. No TypeScript, React, or Vite build is required on the target system.

### Shared RPC service (optional)

For the shared scheduler service, download the Apptainer image and its launcher onto a node where `squeue` works:

```bash
VERSION="{{TAG}}"
BASE="https://github.com/Anish-Chanda/slurm-view/releases/download/${VERSION}"

wget "${BASE}/slurm-view-rpc.sif" "${BASE}/slurm-view-rpc.sif.sha256" "${BASE}/slurm-view-rpc"
sha256sum -c slurm-view-rpc.sif.sha256
chmod +x slurm-view-rpc

RPC_ADDR=0.0.0.0:50551 SLURMVIEW_SHARED_READS=1 ./slurm-view-rpc start
```

Each artifact has CycloneDX (`.cdx.json`) and SPDX (`.spdx.json`) SBOMs, and signed attestations. Verify with `gh attestation verify <file> --repo Anish-Chanda/slurm-view`; see `docs/sbom.md`.

The image bundles PostgreSQL and Valkey, which start unless `DATABASE_URL` or `REDIS_URL` is set. The same image is at `oras://ghcr.io/anish-chanda/slurm-view-rpc:${VERSION}`. See `docs/apptainer.md`.

---
