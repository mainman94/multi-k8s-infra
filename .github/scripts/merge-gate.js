// Pure checks behind the Kargo merge gate (kargo-automerge.yml). The workflow
// fetches the PR files and acts on the result; everything that decides lives
// here and is tested in merge-gate.test.js. The workflow loads this file from
// the base commit, so a PR cannot change the rules that judge it.
//
// Renovate PRs are judged by the central merge gate (mainman94/merge-gate),
// which keeps its own copy of the Renovate rules.
"use strict";

const KARGO_VALUES = /^eggenberg-talos-cluster-1\/argocd-apps-configuration\/pmhme-chart\/[^/]+\/values\.yaml$/;
const KARGO_APP = /^eggenberg-talos-cluster-1\/argocd-apps\/pmhme\/pmhme-[^/]+\.yaml$/;

// The Application also has a targetRevision for the values source (main);
// only the chart version may change, never a branch name.
function onlyChartVersion(patch) {
  return patch
    .split("\n")
    .filter((l) => /^[+-]/.test(l))
    .every((l) => /^[+-]\s+targetRevision: \S+$/.test(l) && !/: (main|HEAD)$/.test(l));
}

// Kargo promotion: the stage values file and the Application's chart
// targetRevision line, at most two files. Returns why it is not a plain
// promotion, or "" when it is.
function kargoRejects(files) {
  const bad = files.filter(
    (f) => !(KARGO_VALUES.test(f.filename) || (KARGO_APP.test(f.filename) && f.patch && onlyChartVersion(f.patch))),
  );
  if (files.length === 0 || files.length > 2 || bad.length) {
    return bad.map((f) => f.filename).join(", ") || `${files.length} files`;
  }
  return "";
}

module.exports = { kargoRejects };
