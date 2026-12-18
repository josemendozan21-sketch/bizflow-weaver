import { describe, expect, it } from "vitest";
import { isCancelledOrder, type Order } from "@/hooks/useOrders";
import {
  classifyOrderForCommission,
  summarizeAdvisorMonth,
  summarizeAdvisorProgress,
} from "@/lib/commissions";
import { summarizeMonthAccrual } from "@/lib/commissionAccrual";

/**
 * Regla: un pedido cancelado no es una venta. No debe aparecer como cobro
 * pendiente ni causar comisión en ninguna pantalla del asesor.
 *
 * Casos reales: MW-IH-01532 (Clínica Santiago León, $1.287.500, cancelado sin
 * pagos) y MW-IH-01344 (Dra. Laser, $263.800, cancelado con un pago registrado).
 */

const base = (over: Partial<Order> = {}): Order =>
  ({
    id: "cancelled-order",
    advisor_id: "ilian",
    advisor_name: "ilianghernandez@gmail.com",
    brand: "magical",
    sale_type: "mayor",
    client_name: "Clinica Santiago LEON",
    product: "Círculo 8 cm (Frío)",
    quantity: 250,
    total_amount: 1_287_500,
    abono: 0,
    payment_complete: false,
    created_at: "2026-11-05T12:00:00",
    production_status: "cancelado",
    invoice_status: "pendiente",
    is_recompra: false,
    shipping_cost: 0,
    ...over,
  }) as Order;

// MW-IH-01344: cancelado, pero con un pago de $263.800 registrado en noviembre.
const paidThenCancelled = base({
  id: "laser-order",
  client_name: "Dra. Laser",
  product: "Labios (Frío)",
  quantity: 50,
  total_amount: 263_800,
  abono: 263_800,
  payment_complete: true,
  payment_proof_url: "https://example/proof.png",
});

const laserPayments = {
  [paidThenCancelled.id]: [
    {
      order_id: paidThenCancelled.id,
      amount: 263_800,
      payment_date: "2026-11-06",
      proof_url: "https://example/proof.png",
    },
  ],
};

describe("pedidos cancelados", () => {
  it("reconoce solo el estado cancelado", () => {
    expect(isCancelledOrder({ production_status: "cancelado" })).toBe(true);
    expect(isCancelledOrder({ production_status: "despachado" })).toBe(false);
    expect(isCancelledOrder({ production_status: null })).toBe(false);
  });

  it("no causa comisión aunque esté pagado", () => {
    const c = classifyOrderForCommission(paidThenCancelled);
    expect(c.status).toBe("excluido");
    expect(c.base).toBe(0);
    expect(c.reason).toContain("cancelado");
  });

  it("un pedido cancelado pagado no suma recaudo ni comisión del mes", () => {
    const accrual = summarizeMonthAccrual(
      [paidThenCancelled],
      laserPayments,
      2026,
      10,
      paidThenCancelled.advisor_id
    );
    expect(accrual.rows).toHaveLength(0);
    expect(accrual.collectedInMonth).toBe(0);
    expect(accrual.commissionAccrued).toBe(0);
    expect(accrual.commissionPayable).toBe(0);
  });

  it("un pedido cancelado sin pagos no aparece en el avance del asesor", () => {
    const progress = summarizeAdvisorProgress(
      [base()],
      2026,
      10,
      "ilian"
    );
    expect(progress.ordersCount).toBe(0);
    expect(progress.totalWithVat).toBe(0);
  });

  it("el panel de contabilidad lo marca excluido y no le causa comisión", () => {
    const summary = summarizeAdvisorMonth([paidThenCancelled], {}, 2026, 10);
    const line = summary[0].excludedLines.find((l) => l.order.id === paidThenCancelled.id);
    expect(line?.status).toBe("excluido");
    expect(line?.netCommission).toBe(0);
    expect(summary[0].rawCommission).toBe(0);
    expect(summary[0].grossSalesWithVat).toBe(0);
    expect(summary[0].grossOrdersCount).toBe(0);
  });

  it("un pedido no cancelado sí sigue causando comisión", () => {
    const active = base({
      id: "active-order",
      production_status: "despachado",
      abono: 263_800,
      payment_complete: true,
      payment_proof_url: "https://example/proof.png",
    });
    const accrual = summarizeMonthAccrual(
      [active],
      {
        [active.id]: [
          {
            order_id: active.id,
            amount: 263_800,
            payment_date: "2026-11-06",
            proof_url: "https://example/proof.png",
          },
        ],
      },
      2026,
      10,
      "ilian"
    );
    expect(accrual.rows).toHaveLength(1);
    expect(accrual.collectedInMonth).toBe(263_800);
    expect(accrual.commissionAccrued).toBeGreaterThan(0);
  });
});
