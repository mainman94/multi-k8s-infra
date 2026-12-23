"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const g = require("./merge-gate.js");

const APP = "eggenberg-talos-cluster-1/argocd-apps/pmhme/pmhme-test.yaml";
const VALUES = "eggenberg-talos-cluster-1/argocd-apps-configuration/pmhme-chart/test/values.yaml";

test("kargo: values file plus chart targetRevision is a plain promotion", () => {
  assert.equal(
    g.kargoRejects([
      { filename: VALUES, patch: "-    tag: a\n+    tag: b" },
      { filename: APP, patch: "@@\n-      targetRevision: 0.4.0\n+      targetRevision: 0.5.0" },
    ]),
    "",
  );
});

test("kargo: switching the Application to a branch is rejected", () => {
  assert.equal(g.kargoRejects([{ filename: APP, patch: "-      targetRevision: 0.4.0\n+      targetRevision: main" }]), APP);
});

test("kargo: any other file, or more than two, is rejected", () => {
  assert.equal(g.kargoRejects([{ filename: VALUES }, { filename: ".github/scripts/merge-gate.js" }]), ".github/scripts/merge-gate.js");
  assert.equal(g.kargoRejects([{ filename: VALUES }, { filename: VALUES }, { filename: VALUES }]), "3 files");
  assert.equal(g.kargoRejects([]), "0 files");
});
