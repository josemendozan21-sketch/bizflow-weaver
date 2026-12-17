import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("gallery read access migration", () => {
  it("restricts gallery reads to authenticated staff without changing other permissions", () => {
    const sql = readFileSync(
      "drizzle/migrations/0035_restrict_gallery_read_to_staff.sql",
      "utf8",
    );
    const statements = sql.split(";").map((statement) => statement.trim()).filter(Boolean);

    expect(statements).toHaveLength(1);
    expect(statements[0].replace(/\s+/g, " ")).toBe(
      'ALTER POLICY "Authenticated can view gallery" ON public.product_gallery TO authenticated USING ((select public.is_staff((select auth.uid()))))',
    );
  });
});