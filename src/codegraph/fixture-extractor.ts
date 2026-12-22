import { readFileSync } from "node:fs";
import { GRAPH_SCHEMA_VERSION, type GraphDocument } from "../contracts/types.js";
import type { Extractor } from "./ports.js";

/**
 * Loads a fixed GraphDocument (e.g. fixtures/minimal/graph.golden.json) and stamps it as the
 * active extractor's output: target, builtAt, id, version and the current `schemaVersion`.
 */
export class FixtureExtractor implements Extractor {
  readonly id = "fake";
  readonly version = "0.0.0";

  constructor(private readonly goldenPath: string) {}

  async extract(input: {
    repoKey: string;
    rootLabel: string;
  }): Promise<GraphDocument> {
    const doc = JSON.parse(
      readFileSync(this.goldenPath, "utf8"),
    ) as GraphDocument;
    doc.target = { repoKey: input.repoKey, rootLabel: input.rootLabel };
    doc.builtAt = new Date().toISOString();
    doc.extractorId = this.id;
    doc.extractorVersion = this.version;
    doc.schemaVersion = GRAPH_SCHEMA_VERSION;
    return doc;
  }
}
