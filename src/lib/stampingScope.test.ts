import { describe, expect, it } from "vitest";
import { isColorSampleDone, isColorSamplePending } from "./stampingScope";

describe("pedidos sin logo en Estampación", () => {
  const base = { logo_file: null, stamp_size_status: "aprobado", stamp_inkgel_photo_url: "foto.jpg" };

  it("sigue visible como terminado cuando la asesora aprueba la muestra de color", () => {
    const o = { ...base, stamp_inkgel_status: "aprobado" };
    expect(isColorSamplePending(o)).toBe(false);
    expect(isColorSampleDone(o)).toBe(true);
  });

  it("es trabajo pendiente mientras la muestra de color no está aprobada", () => {
    const o = { ...base, stamp_inkgel_status: "pendiente" };
    expect(isColorSamplePending(o)).toBe(true);
    expect(isColorSampleDone(o)).toBe(false);
  });

  it("no aparece si Estampación nunca le hizo muestra de color", () => {
    expect(isColorSampleDone({ ...base, stamp_inkgel_photo_url: null, stamp_inkgel_status: "aprobado" })).toBe(false);
  });

  it("no aplica a pedidos con logo", () => {
    expect(isColorSampleDone({ ...base, logo_file: "logo.png", stamp_inkgel_status: "aprobado" })).toBe(false);
  });
});
