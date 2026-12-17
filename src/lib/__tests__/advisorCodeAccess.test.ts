import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("drizzle/migrations/0036_admin_update_advisor_code.sql", "utf8");

describe("administrative advisor code access", () => {
  it("requires the authenticated administrator role before any update", () => {
    const guard = sql.indexOf("NOT public.has_role(auth.uid(), 'admin'::public.app_role)");
    expect(guard).toBeGreaterThan(-1);
    expect(sql.indexOf("USING ERRCODE = '42501'")).toBeGreaterThan(guard);
    expect(sql.indexOf("UPDATE public.profiles")).toBeGreaterThan(sql.indexOf("USING ERRCODE = '42501'"));
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.admin_update_advisor_code(uuid, text) FROM PUBLIC, anon");
  });

  it("changes only the selected user's code and rejects nonexistent users", () => {
    expect(sql).toContain("UPDATE public.profiles SET advisor_code = v_code WHERE user_id = _user_id;");
    expect(sql).toContain("IF NOT FOUND THEN");
    expect(sql).toContain("USING ERRCODE = 'P0002'");
    expect(sql.match(/UPDATE public\./g)).toHaveLength(1);
  });
});