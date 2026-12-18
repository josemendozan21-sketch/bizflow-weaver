import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";

export interface Order {
  id: string;
  order_code?: string | null;
  line_index?: number | null;
  line_count?: number | null;
  logo_url_2?: string | null;
  logo_name?: string | null;
  logo_name_2?: string | null;
  logo_count?: number | null;
  brand: string;
  sale_type: string;
  client_name: string;
  client_nit: string | null;
  client_phone: string | null;
  client_email: string | null;
  client_address: string | null;
  client_address_complement?: string | null;
  client_city: string | null;
  product: string;
  quantity: number;
  delivered_quantity?: number | null;
  unit_price: number | null;
  total_amount: number | null;
  abono: number | null;
  ink_color: string | null;
  gel_color: string | null;
  silicone_color: string | null;
  logo_url: string | null;
  observations: string | null;
  personalization: string | null;
  advisor_id: string;
  advisor_name: string;
  production_status: string;
  delivery_date: string | null;
  created_at: string;
  updated_at: string;
  payment_method: string | null;
  payment_proof_url: string | null;
  payment_complete: boolean | null;
  dispatched_at: string | null;
  transportadora: string | null;
  numero_guia: string | null;
  dispatch_notes: string | null;
  invoice_number: string | null;
  invoice_amount: number | null;
  invoice_notes: string | null;
  invoice_date: string | null;
  invoice_status: string;
  invoice_file_url: string | null;
  is_recompra: boolean;
  shipping_cost: number | null;
  shipping_payment_mode?: string | null;
  shipping_set_at?: string | null;
  shipping_set_by_name?: string | null;
  returned_at: string | null;
  return_notes: string | null;
  is_credit: boolean | null;
  payment_due_date: string | null;
  credit_dispatched_pending_payment: boolean | null;
}

type PaymentFields = Pick<Order, "sale_type" | "total_amount" | "abono" | "payment_method" | "payment_complete" | "payment_proof_url"> &
  Partial<Pick<Order, "shipping_cost" | "shipping_payment_mode">>;

/** Modos de cobro del envío. */
export const SHIPPING_MODE_LABELS: Record<string, string> = {
  pendiente: "Envío sin definir",
  contraentrega: "Envío contraentrega",
  por_cobrar: "Envío por cobrar",
  incluido_anticipos: "Envío incluido en los anticipos",
};

/** Valor del envío que aún debe sumarse al saldo del pedido. */
export function getOrderShippingDue(order: PaymentFields): number {
  if (order.shipping_payment_mode !== "por_cobrar") return 0;
  return Math.max(Number(order.shipping_cost) || 0, 0);
}

export type ShippingStatusTone = "amber" | "green" | "neutral";

export interface ShippingStatus {
  mode: string;
  label: string;
  tone: ShippingStatusTone;
  /** Valor del flete que Logística debe cobrar al entregar. */
  due: number;
}

/** Etiqueta de envío para Logística (qué cobrar del flete y qué no). */
export function getShippingStatus(order: PaymentFields): ShippingStatus {
  const mode = order.shipping_payment_mode || "pendiente";
  const cost = Math.max(Number(order.shipping_cost) || 0, 0);
  if (mode === "contraentrega") {
    return { mode, label: "Envío contraentrega — cobrar flete al cliente", tone: "amber", due: 0 };
  }
  if (mode === "por_cobrar") {
    return {
      mode,
      label: `Envío por cobrar $${cost.toLocaleString("es-CO")} — cobrar al entregar`,
      tone: "amber",
      due: cost,
    };
  }
  if (mode === "incluido_anticipos") {
    return { mode, label: "Envío ya pagado (incluido en los anticipos)", tone: "green", due: 0 };
  }
  return { mode: "pendiente", label: "Envío sin definir", tone: "neutral", due: 0 };
}

function isProductFullyPaid(order: PaymentFields): boolean {
  return Boolean(
    order.payment_complete ||
      order.payment_method === "pagado" ||
      order.payment_method === "obsequio" ||
      (order.sale_type === "menor" && order.payment_proof_url)
  );
}

export function isOrderFullyPaid(order: PaymentFields): boolean {
  return isProductFullyPaid(order) && getOrderShippingDue(order) === 0;
}

export function getOrderPaidAmount(order: PaymentFields): number {
  const total = Number(order.total_amount) || 0;
  if (isProductFullyPaid(order)) return total;
  return Math.min(Number(order.abono) || 0, total);
}

/** Saldo pendiente: producto pendiente + envío por cobrar. */
export function getOrderBalance(order: PaymentFields): number {
  const total = Number(order.total_amount) || 0;
  const productDue = Math.max(total - getOrderPaidAmount(order), 0);
  return productDue + getOrderShippingDue(order);
}

/**
 * Un pedido cancelado ya no es una venta: no debe generar cobros, saldo
 * pendiente, comisiones ni trabajo pendiente en ninguna pantalla.
 */
export function isCancelledOrder(order: { production_status?: string | null }): boolean {
  return order.production_status === "cancelado";
}

export const PRODUCTION_STATUS_LABELS: Record<string, string> = {
  pendiente: "Pendiente",
  diseno: "En diseño",
  produccion_cuerpos: "Producción de cuerpos",
  estampacion: "Estampación",
  dosificacion: "Dosificación",
  sellado: "Sellado",
  recorte: "Recorte",
  empaque: "Empaque",
  listo: "Listo para despacho",
  despachado: "Despachado",
  entregado: "Entregado",
  cancelado: "Cancelado",
};

export const PRODUCTION_STATUS_COLORS: Record<string, string> = {
  pendiente: "bg-yellow-100 text-yellow-800",
  diseno: "bg-purple-100 text-purple-800",
  produccion_cuerpos: "bg-blue-100 text-blue-800",
  estampacion: "bg-indigo-100 text-indigo-800",
  dosificacion: "bg-cyan-100 text-cyan-800",
  sellado: "bg-teal-100 text-teal-800",
  recorte: "bg-orange-100 text-orange-800",
  empaque: "bg-pink-100 text-pink-800",
  listo: "bg-green-100 text-green-800",
  despachado: "bg-emerald-100 text-emerald-800",
  entregado: "bg-gray-100 text-gray-800",
};

export function useOrders() {
  const { user, role } = useAuth();

  return useQuery({
    queryKey: ["orders", user?.id, role],
    enabled: !!user && !!role,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      // El servidor corta en 1000 filas por consulta: se trae página por página
      // para que aparezca todo el historial (abril, mayo, junio...).
      const data = await fetchAllRows<Order>((from, to) => {
        let query = supabase
          .from("orders")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true });
        // Para asesores, filtramos explícitamente por advisor_id (coincide con RLS)
        // y evitamos depender solo de las RLS, que pueden devolver [] si el token está rotando.
        if (role === "asesor_comercial" && user?.id) {
          query = query.eq("advisor_id", user.id);
        }
        return query.range(from, to) as any;
      });
      return data;
    },
  });
}

export function useCreateOrder() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (order: Omit<Order, "id" | "created_at" | "updated_at" | "order_code">) => {
      const { data, error } = await supabase
        .from("orders")
        .insert(order)
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (err: any) => {
      toast({ title: "Error al crear pedido", description: err.message, variant: "destructive" });
    },
  });
}

export function useUpdateOrderStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, production_status }: { id: string; production_status: string }) => {
      const { error } = await supabase
        .from("orders")
        .update({ production_status })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}
