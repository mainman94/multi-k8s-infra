# AGENTS

Talos Linux + Kubernetes homelab, managed fully via GitOps. Push to git →
ArgoCD syncs. No `kubectl apply` for app changes — which means whatever
reaches `main` reaches the cluster, and `make preflight` is the last gate.

## Local workflow

| Command                        | What it does                                        |
| ------------------------------ | --------------------------------------------------- |
| `make help`                    | List every target                                   |
| `make tools`                   | Install the pinned toolchain from `mise.toml`       |
| `make hooks`                   | Install the git pre-commit hook (do this once)      |
| `make preflight`               | The full gate: hooks + kube-linter + every kustomize build |
| `make lint`                    | All pre-commit hooks over the whole tree            |
| `make fmt`                     | Reformat YAML and shell in place                    |
| `make kustomize`               | Build every overlay and base                        |
| `make kubeconform`             | Schema validation (needs network for the CRD catalog) |
| `make scan`                    | trivy config scan of the cluster manifests          |

`.devcontainer/` provides helm; everything else comes from mise.

**Tool versions live in `mise.toml` and nowhere else** — kubectl (which
carries kustomize), kube-linter, kubeconform, python, prek, actionlint,
shellcheck and trivy. The dev container's post-create runs `mise install`, and
CI installs from the same file with `jdx/mise-action`. Renovate bumps the pins.

## Layout (`eggenberg-talos-cluster-1/`)

- `app-of-app/app-of-app.yaml` — root ArgoCD Application. Recursively syncs everything under `argocd-apps/` (`directory.recurse: true`).
- `argocd-apps/<name>/` — ArgoCD `Application` manifests (one dir per app). Adding a file here auto-registers it via the app-of-apps recurse — no manual wiring.
- `argocd-apps-configuration/<name>/` — Helm `values.yaml` and/or Kustomize `base/`, `overlays/`, `components/` for each app.
- `bootstrap/` — one-time cluster setup (Cilium, ArgoCD). Not synced by ArgoCD.

## App pattern (3-source Application)

Standard Helm app references chart + values + config path from this repo:

```yaml
spec:
  sources:
    - repoURL: <chart-repo>
      targetRevision: <chart-version>
      chart: <chart>
      helm:
        valueFiles:
          - $values/eggenberg-talos-cluster-1/argocd-apps-configuration/<name>/values.yaml
    - repoURL: https://github.com/mainman94/multi-k8s-infra
      targetRevision: main
      ref: values
    - repoURL: https://github.com/mainman94/multi-k8s-infra
      targetRevision: main
      path: "eggenberg-talos-cluster-1/argocd-apps-configuration/<name>"
```

Every Application uses `project: homelab` (`argocd-apps/argocd-project/homelab.yaml`); only the root `app-of-app` stays on `default`. The project allows only the repos listed in its `sourceRepos` and the in-cluster server. **A new chart repo must be added to `sourceRepos` before its Application can sync.** Namespaces are open (`*`) on purpose. Our own repo is referenced as `targetRevision: main`, never `HEAD`.

`pmhme` (custom apps) runs the Helm chart from `mainman94/portfolio` (`charts/pmhme`, published to `oci://ghcr.io/mainman94/charts/pmhme`) in every stage: Applications in `argocd-apps/pmhme/pmhme-<stage>.yaml`, values in `argocd-apps-configuration/pmhme-chart/<stage>/values.yaml`. Images and the chart version are promoted by Kargo (`kargo/pmhme-portfolio`, stages dev → test → prod) — do not hand-edit image tags or the chart `targetRevision` unless asked. `main` only accepts pull requests, so a Kargo promotion pushes a `kargo/<stage>/<promotion>` branch, opens a PR, and `.github/workflows/kargo-automerge.yml` enables auto-merge on it (only for the stage values file and the Application's targetRevision line); Kargo's `git-wait-for-pr` step then continues.

## Automated checks

`.pre-commit-config.yaml` runs on every commit and mirrors
`.github/workflows/argocd-lint.yml`, minus kubeconform — that one fetches CRD
schemas over the network, so it stays in CI and in `make kubeconform`.

Two more hooks cover the workflows: **`actionlint`** (schema, expressions and
the shell in `run:` blocks) and **`zizmor`** (CI/CD security patterns). Its
configuration is in `.github/zizmor.yml`.

**Renovate PRs are judged by the central merge gate**, `mainman94/merge-gate`:
a scheduled workflow there (GitHub App `ph-merge-gate`) reviews the open
Renovate PRs of every repo in its `policy.json` and enables auto-merge on the
ones that pass. Its rules live in that repo, so nothing here can loosen them.
The old in-repo `renovate-ai-automerge.yml` is gone.

The rules the Kargo gate decides by live in `.github/scripts/merge-gate.js`,
tested by `merge-gate.test.js` (the `merge-gate-tests` hook). The workflow
loads the file from the **base** commit, never the PR's copy, so a PR cannot
loosen the rules that judge it. Every action reference is pinned to a **commit SHA** with
the tag in a trailing comment; Renovate keeps the digests current.

Hook repos in `.pre-commit-config.yaml` follow the same rule: `rev:` is a
commit SHA with a `# frozen: <tag>` comment. Renovate reads that comment to
update both, but it cannot convert a plain tag, so freeze a new hook yourself
(`prek update --freeze`).

Two hooks are repo-specific:

- **`kustomize-build`** — builds every kustomization under the cluster directory. A
  kustomization that does not build is a manifest ArgoCD cannot sync.
  `kind: Component` kustomizations are skipped: a component resolves against
  the overlay that includes it and is not buildable alone.
- **`kube-linter`** — workload best practices, configured by
  `.kube-linter.yaml` (which excludes `dangling-service`, a false positive for
  Rollouts-backed services).

Both fail with a printed note when their binary is missing, so a green local
run always means the check ran. Install the tools or use the dev container.

## Scanning

Two workflows, deliberately split:

- **`argocd-lint.yml`** — schema and security: kubeconform, kube-linter,
  checkov (fails the job; known false positives live in `.checkov.yaml`). kubeconform runs `scripts/kubeconform.sh`, the same
  thing `make kubeconform` runs, so the flags cannot drift between them.
- **`ci.yml`** — the repo's own hooks, which is where the kustomize builds
  live. Nothing in CI checked those before, so a base or overlay that did not
  build reached `main` and ArgoCD found out first.

**kubeconform no longer passes on missing schemas.** It ran with
`-ignore-missing-schemas` and an explicit `-skip InfisicalSecret,Warehouse,Cluster`,
which meant any kind the catalog did not know about was silently accepted —
the opposite of what a schema check is for. Every CRD this repo uses has a
schema in the datreeio catalog (Warehouse and Cluster included; InfisicalSecret
is gone since the move to external-secrets), so the run is now `-strict` with
no blanket ignore. A genuinely schema-less CRD goes in `SKIP_KINDS` in
`scripts/kubeconform.sh` with a comment saying why.

The one thing strict validation does need care with: a CRD can mark a field
`required` *and* give it a default, as Kargo's Warehouse does with `interval`.
The API server fills the default in, so the cluster accepts the manifest and a
static validator cannot. Write the documented default explicitly (that is what
`interval: 5m0s` in `warehouse.yaml` is) rather than skipping the kind.

Locally, `make scan` adds a trivy config pass over the manifests — a
different rule set from checkov, and worth running before a change that
touches securityContext or RBAC.

## Agent tooling

`.claude/` is checked in, so every agent working here starts from the same
setup:

- **`agents/manifest-reviewer.md`** — reviews changed manifests for security,
  resource hygiene and the conventions below. Worth asking for by name before
  pushing anything that changes a workload.
- **`skills/preflight/SKILL.md`** — runs `make preflight` and reports what
  failed.
- **`skills/new-argo-app/`** — scaffolds a new ArgoCD application from
  `templates/`, which keeps the 3-source Application pattern intact.
- **`hooks/guard-secrets.sh`** (PreToolUse) blocks a write that would commit a
  plaintext secret; **`hooks/format-yaml.sh`** (PostToolUse) formats what was
  just written, so `yamlfmt` in CI does not fail on whitespace.

The hooks fire automatically from `settings.json`; the agent and skills are
invoked deliberately.

## Merge requirements

Four checks are required on a pull request: `pre-commit`,
`Schema Validation (kubeconform)`, `Best Practices (kube-linter)` and
`Security Scan (checkov)`. The names
are the **job names** — the ruleset in the `homelab` repo matches on those, so
renaming a job in `ci.yml` or `argocd-lint.yml` without updating the ruleset
leaves every PR permanently `blocked` waiting for a check that no longer
reports under that name.

The bot merge gates (`kargo-automerge.yml` here, and the central
`mainman94/merge-gate` for Renovate) are not required checks, so each one must
switch auto-merge off itself when it rejects.

## Conventions

- Everything is YAML. Formatted by `yamlfmt` (`.yamlfmt`), linted by `kube-linter` (`.kube-linter.yaml`).
- Validate before commit: `make preflight`.
- Secrets via External Secrets Operator + OpenBao — never commit plaintext secrets. `gitleaks` runs on every commit as a backstop, not as the rule.
- Backups: Velero + Kopia → Backblaze S3.

## Tooling notes

- No standalone `yamlfmt`/`kube-linter` on PATH outside the dev container — they run through `pre-commit` and `scripts/`.
- Kustomize builds via `kubectl kustomize <dir>` (no standalone `kustomize`).
- `helm` and `kubectl` are available in the dev container.
