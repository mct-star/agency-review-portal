import { describe, expect, it } from "vitest";
import { buildMetricoolRow, METRICOOL_HEADERS } from "./metricool-row";
import type { PieceMedia } from "@/lib/content/piece-media";

const noMedia: PieceMedia = { shape: "none", items: [] };
const base = {
  markdown_body: "Hook.\n\nThe guide is in the first comment.",
  first_comment: "One line.\nhttps://agencymedicalmarketing.com/book",
  post_type: "tactical",
  scheduled_date: "2026-12-07",
  scheduled_time: "08:00",
  title: "Post",
};
const col = (cells: string[], name: string) => cells[METRICOOL_HEADERS.indexOf(name)];
const build = (piece: Record<string, unknown>, networks: string[]) =>
  buildMetricoolRow({ piece: { ...base, ...piece } as never, weekStart: "2026-12-07", isDraft: false, companyNetworks: networks, media: noMedia, altTexts: [] }).cells;

describe("LinkedIn export carries tracking tags", () => {
  it("tags the first comment of a LinkedIn-only row with the post's ISO week and piece id", () => {
    const cells = build({ id: "piece-1" }, ["linkedin"]);
    const comment = cells[61];
    expect(comment).toContain("https://agencymedicalmarketing.com/book?utm_source=linkedin&utm_medium=social-personal&utm_campaign=2026-W50&utm_content=piece-1");
  });
  it("uses the company medium for an agency_ post type", () => {
    const cells = build({ id: "piece-2", post_type: "agency_product_story" }, ["linkedin"]);
    expect(cells[61]).toContain("utm_medium=social-company");
  });
  it("never tags a row that also goes to other networks, where utm_source=linkedin would be wrong", () => {
    const cells = build({ id: "piece-3" }, ["linkedin", "facebook"]);
    expect(cells[61]).not.toContain("utm_");
    expect(col(cells, "Text")).not.toContain("utm_");
  });
  it("leaves a row with no piece id untouched", () => {
    expect(build({}, ["linkedin"])[61]).not.toContain("utm_");
  });
});
