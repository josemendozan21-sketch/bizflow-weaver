import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ProcessChangeLogPanel from "@/components/production/ProcessChangeLogPanel";
import { fetchLogoPendingByOrder } from "@/lib/logoPending";
import UnroutedOrdersPanel from "@/components/production/UnroutedOrdersPanel";

import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  CheckCircle2,
  Play,
  Paintbrush,
  AlertTriangle,
  Download,
  Info,
  Upload,
  Camera,
  Loader2,
  Search,
} from "lucide-react";
import { useProductionOrders, type ProductionOrder } from "@/hooks/useProductionOrders";
import { normalizeStages, TERMINAL_STAGES } from "@/lib/orderFlow";
import { isColorSampleDone, isColorSamplePending } from "@/lib/stampingScope";

import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { OperatorPromptDialog } from "./OperatorPromptDialog";
import { StageLogsList } from "./StageLogsList";
import { ensureProductionOrder } from "@/lib/orderFlow";
import { matchesQuery } from "@/lib/search";
import OrderCodeBadge from "@/components/common/OrderCodeBadge";
import DeliveryProgressBadge from "@/components/common/DeliveryProgressBadge";
import { LogoPreview } from "@/components/diseno/LogoPreview";
import { useOrderLineContext, type OrderLineContext } from "@/hooks/useOrderLineContext";

interface BodyStockItem {
  id: string;
  referencia: string;
  available: number;
  brand: string;
}

interface LogoRequestInfo {
  id: string;
  order_id?: string | null;
  status: string;
  adjusted_logo_url: string | null;
  original_logo_url: string;
  client_name: string;
}

interface PendingIntakeOrder {
  id: string;
  client_name: string;
  brand: string;
  product: string;
  quantity: number;
  advisor_name: string | null;
  delivery_date: string | null;
  created_at: string;
  ink_color?: string | null;
  ink_count?: number | null;
  ink_color_2?: string | null;
  ink_color_3?: string | null;
  glitter_color?: string | null;
  gel_color?: string | null;
  silicone_color?: string | null;
  logo_url?: string | null;
  logo_url_2?: string | null;
  logos?: Array<{ name?: string | null; url?: string | null }> | null;
  logo_count?: number | null;
  logo_name?: string | null;
  logo_name_2?: string | null;
  order_code?: string | null;
  line_index?: number | null;
  line_count?: number | null;
  is_recompra?: boolean | null;
  observations?: string | null;
  advisor_id?: string | null;
  delivered_quantity?: number | null;
}

const STATUS_BADGE: Record<string, { label: string; variant: "secondary" | "default" | "outline" }> = {
  pendiente: { label: "Pendiente", variant: "secondary" },
  en_proceso: { label: "En proceso", variant: "default" },
  finalizado: { label: "Finalizado", variant: "outline" },
};

export const EstampacionProductionView = () => {
  const { orders: allOrders, stageLogs, isLoading, startStamping, completeStamping } = useProductionOrders();
  const qc = useQueryClient();
  const [receivingId, setReceivingId] = useState<string | null>(null);

  const receiveForSample = async (o: PendingIntakeOrder) => {
    setReceivingId(o.id);
    try {
      await ensureProductionOrder(
        {
          id: o.id,
          brand: o.brand,
          client_name: o.client_name,
          product: o.product,
          quantity: o.quantity,
          ink_color: o.ink_color,
          ink_count: o.ink_count,
          ink_color_2: o.ink_color_2,
          ink_color_3: o.ink_color_3,
          glitter_color: o.glitter_color,
          gel_color: o.gel_color,
          silicone_color: o.silicone_color,
          logo_url: o.logo_url,
          observations: o.observations,
          advisor_id: o.advisor_id,
          delivery_date: o.delivery_date,
        },
        { needsCuerpos: true, keepOrderStatus: true, sampleOnly: true }
      );
      toast.success("Pedido recibido en estampación para muestra. Inventarios sigue pendiente de ingresarlo.");
      qc.invalidateQueries({ queryKey: ["production_orders"] });
      qc.invalidateQueries({ queryKey: ["orders_pending_intake_estampacion"] });
    } catch (e) {
      toast.error((e as Error).message || "No se pudo recibir el pedido");
    } finally {
      setReceivingId(null);
    }
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [operatorPrompt, setOperatorPrompt] = useState<
    | { mode: "start" | "finish"; orderId: string; clientName: string }
    | null
  >(null);

  // Estampación solo debe ver pedidos cuyo flujo incluya estampación (es decir, con logo).
  // Incluye los que están en producción de cuerpos para poder adelantar la muestra, y
  // los que ya avanzaron con la estampación finalizada (para que no desaparezcan sin rastro).
  const belongsToStamping = (o: ProductionOrder) => {
    // Pedido al por mayor sin logo: igual necesita muestra de color de gel / escarcha.
    // Cuando la asesora aprueba esa muestra el pedido sigue visible en "Finalizadas".
    if (isColorSamplePending(o) || isColorSampleDone(o)) return true;
    const stages = normalizeStages(o as any);
    return stages.includes("estampacion") || o.current_stage === "estampacion";
  };
  // Las muestras se consideran resueltas cuando están finalizadas o ya las aprobó el asesor.
  // Ojo: esto NO significa que la estampación del pedido esté hecha.
  const SAMPLE_DONE = ["finalizado", "aprobado"];
  const areSamplesDone = (o: ProductionOrder) =>
    SAMPLE_DONE.includes(o.stamp_size_status ?? "") && SAMPLE_DONE.includes(o.stamp_inkgel_status ?? "");
  // La estampación solo está terminada cuando el pedido ya salió de la etapa de
  // estampación (se pulsó "Finalizar estampación") o de producción de cuerpos.
  const isStageActive = (o: ProductionOrder) =>
    o.current_stage === "estampacion" || o.current_stage === "produccion_cuerpos";

  const stampingScope = allOrders.filter(
    (o) => !TERMINAL_STAGES.includes(o.current_stage) && belongsToStamping(o),
  );
  // Trabajo real pendiente: el pedido sigue en estampación / cuerpos, tenga o no
  // las muestras aprobadas (aprobar la muestra no estampa las unidades).
  // "Finalizado" lo marca Estampación al terminar el trabajo; "aprobado" es solo la
  // autorización del asesor y no cierra la etapa.
  const isStampingFinished = (o: ProductionOrder) =>
    o.stamp_size_status === "finalizado" && o.stamp_inkgel_status === "finalizado";
  const estampacionOrders = stampingScope.filter(
    (o) => isStageActive(o) && !isStampingFinished(o) && !isColorSampleDone(o),
  );
  // Red de seguridad: pedidos con logo cuyas muestras siguen pendientes pero
  // que ya avanzaron a otra etapa (p. ej. la ruta se armó sin estampación).
  // Si no se listan aquí quedan invisibles y no hay dónde subir las muestras.
  const missedStamping = stampingScope.filter((o) => !areSamplesDone(o) && !isStageActive(o));
  // Ya estampados: se muestran solo como consulta (sin acciones) para no reiniciar el proceso.
  const finishedOrders = stampingScope.filter(
    (o) => isStampingFinished(o) || isColorSampleDone(o) || (areSamplesDone(o) && !isStageActive(o)),
  );



  // La búsqueda aplica a las tres listas de pedidos, para que un pedido ya terminado
  // (p. ej. sin logo con el color aprobado) se encuentre aunque no esté en "Órdenes".
  const q = searchQuery.trim();
  const bySearch = (list: ProductionOrder[]) =>
    q
      ? list.filter((o) =>
          matchesQuery(
            [(o as any).order_code, o.client_name, o.logo_file, o.advisor_name, o.molde, o.thermo_size, o.ink_color, o.gel_color],
            q,
          ),
        )
      : list;
  const filteredOrders = bySearch(estampacionOrders);
  const filteredMissed = bySearch(missedStamping);
  const filteredFinished = bySearch(finishedOrders);

  // Contexto de producto (Producto N de M dentro del mismo pedido del cliente)
  const { contextById: lineContext } = useOrderLineContext(allOrders.map((o) => o.order_id));

  const bodyStockQuery = useQuery({
    queryKey: ["body_stock_estampacion"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("body_stock")
        .select("*")
        .order("referencia");
      if (error) throw error;
      return (data ?? []) as BodyStockItem[];
    },
  });

  const logoRequestsQuery = useQuery({
    queryKey: ["logo_requests_for_estampacion"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("logo_requests")
        .select("id, order_id, status, adjusted_logo_url, original_logo_url, client_name, orders(submission_id)");
      if (error) throw error;
      const rows = (data ?? []) as any[];
      // Un pedido con varias referencias tiene una sola solicitud de logo (en la
      // primera línea). La replicamos a las demás líneas del mismo envío para que
      // todas las referencias del pedido lleguen a Estampación con su logo.
      const subs = Array.from(new Set(rows.map((r) => r.orders?.submission_id).filter(Boolean))) as string[];
      const siblings = new Map<string, string[]>();
      for (let i = 0; i < subs.length; i += 200) {
        const { data: sib } = await supabase
          .from("orders")
          .select("id, submission_id")
          .in("submission_id", subs.slice(i, i + 200));
        for (const o of (sib ?? []) as any[]) {
          siblings.set(o.submission_id, [...(siblings.get(o.submission_id) ?? []), o.id]);
        }
      }
      const linked = new Set(rows.map((r) => r.order_id).filter(Boolean));
      const out: LogoRequestInfo[] = [];
      for (const { orders: ord, ...r } of rows) {
        out.push(r as LogoRequestInfo);
        for (const sid of siblings.get(ord?.submission_id) ?? []) {
          if (sid !== r.order_id && !linked.has(sid)) out.push({ ...(r as LogoRequestInfo), order_id: sid });
        }
      }
      return out;
    },
  });

  const orderIdsForLogo = allOrders.map((o) => o.order_id).filter(Boolean) as string[];
  const logoSourceQuery = useQuery({
    queryKey: ["estampacion_logo_source", orderIdsForLogo.join(",")],
    enabled: orderIdsForLogo.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id, is_recompra, logo_source")
        .in("id", orderIdsForLogo);
      if (error) throw error;
      const map: Record<string, { is_recompra: boolean; logo_source: string | null }> = {};
      (data ?? []).forEach((r: any) => { map[r.id] = { is_recompra: r.is_recompra, logo_source: r.logo_source }; });
      return map;
    },
  });
  const logoSourceMap = logoSourceQuery.data ?? {};
  const bodyStock = bodyStockQuery.data ?? [];
  const logoRequests = logoRequestsQuery.data ?? [];

  // Pedidos con logo aprobado que aún no fueron ingresados a producción por Inventarios.
  // Antes quedaban "invisibles": solo aparecían en Diseño de Logos.
  const pendingIntakeQuery = useQuery({
    queryKey: ["orders_pending_intake_estampacion"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select(
          "id, order_code, client_name, brand, product, quantity, advisor_name, delivery_date, created_at, production_status, ink_color, ink_count, ink_color_2, ink_color_3, glitter_color, gel_color, silicone_color, logo_url, logo_url_2, logos, logo_count, logo_name, logo_name_2, line_index, line_count, is_recompra, observations, advisor_id, delivered_quantity"
        )
        .eq("production_status", "pendiente")
        .is("inventory_archived_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as PendingIntakeOrder[];
    },
  });

  const APPROVED_LOGO_STATUSES = ["aprobado", "finalizado"];
  // Emparejamos por pedido (enlace directo solicitud → pedido). El match por nombre
  // solo queda como respaldo para solicitudes antiguas sin enlace.
  const approvedLogoOrderIds = new Set(
    logoRequests
      .filter((lr) => APPROVED_LOGO_STATUSES.includes(lr.status) && lr.order_id)
      .map((lr) => lr.order_id as string)
  );
  const approvedLogoClients = new Set(
    logoRequests
      .filter((lr) => APPROVED_LOGO_STATUSES.includes(lr.status) && !lr.order_id)
      .map((lr) => lr.client_name.trim().toLowerCase())
  );
  // Pedidos con solicitud de Diseño abierta (ajuste/logo sin aprobar): no entran.
  const openLogoOrderIds = new Set(
    logoRequests
      .filter((lr) => lr.order_id && !APPROVED_LOGO_STATUSES.includes(lr.status))
      .map((lr) => lr.order_id as string)
  );
  const orderIdsWithProductionOrder = new Set(
    allOrders.map((o) => o.order_id).filter((id): id is string => Boolean(id))
  );
  // Bloqueo también por otra línea del mismo envío con logo sin aprobar (misma regla que el sistema).
  const intakeIds = (pendingIntakeQuery.data ?? []).map((o) => o.id);
  const groupLogoPendingQuery = useQuery({
    queryKey: ["estampacion_group_logo_pending", intakeIds.join(",")],
    enabled: intakeIds.length > 0,
    queryFn: () => fetchLogoPendingByOrder(intakeIds),
  });
  const groupLogoPending = groupLogoPendingQuery.data ?? new Map<string, string>();
  const pendingIntake = (pendingIntakeQuery.data ?? []).filter(
    (o) =>
      // Logo aprobado por diseño (enlace por pedido, con respaldo por nombre),
      // o recompra con logo ya guardado (no genera solicitud nueva)
      (approvedLogoOrderIds.has(o.id) ||
        approvedLogoClients.has(o.client_name.trim().toLowerCase()) ||
        (Boolean(o.is_recompra) && Boolean(o.logo_url))) &&
      !openLogoOrderIds.has(o.id) &&
      !groupLogoPending.has(o.id) &&
      !orderIdsWithProductionOrder.has(o.id)
  );

  if (isLoading) {
    return <div className="space-y-4">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-32 w-full" />)}</div>;
  }

  const coldStock = bodyStock.filter((item) =>
    item.referencia.toLowerCase().includes("frio") || item.referencia.toLowerCase().includes("frío")
  );
  const thermalStock = bodyStock.filter((item) =>
    item.referencia.toLowerCase().includes("termico") || item.referencia.toLowerCase().includes("térmico")
  );

  return (
    <div className="space-y-4">
    <UnroutedOrdersPanel readOnly />
    <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
      <Input
        placeholder="Buscar por pedido, cliente, referencia, molde, color gel/tinta o asesor..."
        aria-label="Buscar pedido en Estampación"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        className="pl-9"
      />
    </div>
    <Tabs defaultValue="ordenes" className="space-y-4">
      <TabsList className="w-full flex lg:grid lg:grid-cols-7">
        <TabsTrigger value="ordenes">Órdenes ({filteredOrders.length})</TabsTrigger>
        <TabsTrigger value="muestras_pendientes">Muestras pendientes ({filteredMissed.length})</TabsTrigger>
        <TabsTrigger value="finalizadas">Finalizadas ({filteredFinished.length})</TabsTrigger>
        <TabsTrigger value="por_ingresar">Por ingresar ({pendingIntake.length})</TabsTrigger>

        <TabsTrigger value="frios">Productos Fríos ({coldStock.length})</TabsTrigger>
        <TabsTrigger value="termicos">Productos Térmicos ({thermalStock.length})</TabsTrigger>
        <TabsTrigger value="cambios">Historial de cambios</TabsTrigger>
      </TabsList>


      <TabsContent value="ordenes" className="space-y-4">
        {filteredOrders.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            {!q
              ? "No hay órdenes en etapa de estampación actualmente."
              : filteredFinished.length > 0
                ? `Ese pedido no está por estampar: aparece en la pestaña "Finalizadas" (${filteredFinished.length}).`
                : filteredMissed.length > 0
                  ? `Ese pedido aparece en la pestaña "Muestras pendientes" (${filteredMissed.length}).`
                  : "No se encontraron órdenes con ese criterio."}
          </p>
        ) : (
          <div className="space-y-6">
            {groupOrdersByPedido(filteredOrders, lineContext).map((group) => {
              const multi = group.orders.length > 1;
              const withSizePhoto = group.orders.filter((o) => !!o.stamp_size_photo_url).length;
              return (
                <div key={group.key} className={multi ? "rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-3" : "space-y-3"}>
                  {multi && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge variant="outline" className="whitespace-nowrap">Pedido con {group.orders.length} productos</Badge>
                        <span className="text-sm font-medium truncate">{group.orders[0].client_name}</span>
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          withSizePhoto === group.orders.length
                            ? "whitespace-nowrap border-emerald-300 bg-emerald-50 text-emerald-700"
                            : "whitespace-nowrap border-amber-300 bg-amber-50 text-amber-800"
                        }
                      >
                        Fotos cargadas {withSizePhoto}/{group.orders.length}
                      </Badge>
                    </div>
                  )}
                  {multi && withSizePhoto < group.orders.length && (
                    <Alert className="border-amber-300 bg-amber-50 text-amber-800">
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="text-xs">
                        Este pedido tiene varios productos. Sube una foto por cada producto para que el asesor
                        pueda aprobarlos uno a uno.
                      </AlertDescription>
                    </Alert>
                  )}
                  <div className="grid gap-4">
                    {group.orders.map((order) => (
                      <EstampacionOrderCard
                        key={order.id}
                        order={order}
                        lineCtx={order.order_id ? lineContext[order.order_id] : undefined}
                        stageLogs={stageLogs.filter((l) => l.production_order_id === order.id)}
                        logoRequests={logoRequests}
                logoSourceMap={logoSourceMap}
                        onStart={() => setOperatorPrompt({ mode: "start", orderId: order.id, clientName: order.client_name })}
                        onFinish={() => setOperatorPrompt({ mode: "finish", orderId: order.id, clientName: order.client_name })}
                        finishing={completeStamping.isPending && completeStamping.variables?.orderId === order.id}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </TabsContent>

      <TabsContent value="muestras_pendientes" className="space-y-4">
        <Alert className="border-amber-300 bg-amber-50 text-amber-800">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription className="text-xs">
            Pedidos con logo que ya avanzaron en Producción pero cuya estampación no se ha
            finalizado. Puedes subir aquí la muestra de tamaño y la de tinta/gel para que el
            asesor las apruebe.
          </AlertDescription>
        </Alert>
        {filteredMissed.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            No hay pedidos con muestras pendientes fuera de la etapa de estampación.
          </p>
        ) : (
          <div className="grid gap-4">
            {filteredMissed.map((order) => (
              <EstampacionOrderCard
                key={order.id}
                order={order}
                lineCtx={order.order_id ? lineContext[order.order_id] : undefined}
                stageLogs={stageLogs.filter((l) => l.production_order_id === order.id)}
                logoRequests={logoRequests}
                logoSourceMap={logoSourceMap}
                onStart={() => setOperatorPrompt({ mode: "start", orderId: order.id, clientName: order.client_name })}
                onFinish={() => setOperatorPrompt({ mode: "finish", orderId: order.id, clientName: order.client_name })}
                finishing={completeStamping.isPending && completeStamping.variables?.orderId === order.id}
              />
            ))}
          </div>
        )}
      </TabsContent>



      <TabsContent value="finalizadas" className="space-y-4">
        <Alert className="border-emerald-300 bg-emerald-50 text-emerald-800">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-xs">
            Pedidos con la estampación ya finalizada. Se muestran solo para consulta: el pedido
            continúa su proceso en Producción y no debe volver a estamparse.
          </AlertDescription>
        </Alert>
        {filteredFinished.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            No hay pedidos con estampación finalizada.
          </p>
        ) : (
          <div className="grid gap-4">
            {filteredFinished.map((order) => (
              <EstampacionOrderCard
                key={order.id}
                order={order}
                readOnly
                lineCtx={order.order_id ? lineContext[order.order_id] : undefined}
                stageLogs={stageLogs.filter((l) => l.production_order_id === order.id)}
                logoRequests={logoRequests}
                logoSourceMap={logoSourceMap}
                onStart={() => {}}
                onFinish={() => {}}
                finishing={false}
              />
            ))}
          </div>
        )}
      </TabsContent>

      <TabsContent value="por_ingresar" className="space-y-3">
        <Alert className="border-blue-300 bg-blue-50 text-blue-800">
          <Info className="h-4 w-4" />
          <AlertDescription className="text-xs">
            Pedidos con logo aprobado que aún no han sido ingresados por Inventarios. Puedes
            recibirlos para <strong>hacer la muestra y enviarla a aprobación</strong>; no implica
            entrega de cuerpos ni descuento de inventario.
          </AlertDescription>
        </Alert>
        {pendingIntake.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            No hay pedidos pendientes de ingreso.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {pendingIntake.map((o) => {
              const lr =
                logoRequests.find((l) => l.order_id === o.id) ??
                logoRequests.find(
                  (l) => l.client_name.trim().toLowerCase() === o.client_name.trim().toLowerCase()
                );
              const lrUrl = lr?.adjusted_logo_url || lr?.original_logo_url || o.logo_url || null;
              return (
              <Card key={o.id}>
                <CardContent className="p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-sm">{o.client_name}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <OrderCodeBadge code={o.order_code} lineIndex={o.line_index} lineCount={o.line_count} compact />
                        <DeliveryProgressBadge quantity={o.quantity} delivered={o.delivered_quantity} compact />
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant="secondary">Esperando Inventarios</Badge>
                      {o.is_recompra && <Badge className="bg-green-100 text-green-800">Recompra</Badge>}
                    </div>
                  </div>
                  <Row label="Producto" value={o.product} />
                  <Row label="Cantidad" value={`${o.quantity} uds`} />
                  <Row label="Asesor" value={o.advisor_name || "—"} />
                  {o.delivery_date && (
                    <Row label="Fecha de entrega" value={new Date(o.delivery_date).toLocaleDateString()} />
                  )}
                  {(o.ink_color || o.gel_color || o.silicone_color) && (
                    <>
                      {o.ink_color && <Row label={(o.ink_count ?? 1) > 1 ? "Color de tinta 1" : "Color de tinta"} value={o.ink_color} />}
                      {o.ink_color_2 && <Row label="Color de tinta 2" value={o.ink_color_2} />}
                      {o.ink_color_3 && <Row label="Color de tinta 3" value={o.ink_color_3} />}
                      {o.glitter_color && <Row label="Color de escarcha" value={o.glitter_color} />}
                      {o.gel_color && <Row label="Color de gel" value={o.gel_color} />}
                      {o.silicone_color && <Row label="Color de silicona" value={o.silicone_color} />}
                    </>
                  )}
                  {o.observations && <Row label="Observaciones" value={o.observations} />}
                  {lrUrl ? (
                    <div className="rounded-md border p-2 space-y-2 mt-2">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Logo {lr?.adjusted_logo_url ? "(ajustado)" : "(original)"}
                      </p>
                      <LogoPreview url={lrUrl} alt={`Logo ${o.client_name}`} maxHeightClass="max-h-24" />
                      <a href={lrUrl} download target="_blank" rel="noopener noreferrer">
                        <Button size="sm" variant="outline" className="w-full">
                          <Download className="h-3 w-3 mr-1" /> Descargar logo
                        </Button>
                      </a>
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground mt-2">Sin archivo de logo disponible.</p>
                  )}
                  {(o.logos || [])
                    .slice(1)
                    .filter((l) => l?.url)
                    .map((l, i) => (
                      <div key={`${o.id}-logo-${i}`} className="rounded-md border p-2 space-y-2 mt-2">
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Logo {i + 2} {l?.name ? `— ${l.name}` : ""}
                        </p>
                        <LogoPreview url={l!.url!} alt={`Logo ${i + 2} ${o.client_name}`} maxHeightClass="max-h-24" />
                        <a href={l!.url!} download target="_blank" rel="noopener noreferrer">
                          <Button size="sm" variant="outline" className="w-full">
                            <Download className="h-3 w-3 mr-1" /> Descargar logo {i + 2}
                          </Button>
                        </a>
                      </div>
                    ))}
                  {!(o.logos || []).length && o.logo_url_2 && (
                    <div className="rounded-md border p-2 space-y-2 mt-2">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Logo 2 {o.logo_name_2 ? `— ${o.logo_name_2}` : ""}
                      </p>
                      <LogoPreview url={o.logo_url_2} alt={`Logo 2 ${o.client_name}`} maxHeightClass="max-h-24" />
                      <a href={o.logo_url_2} download target="_blank" rel="noopener noreferrer">
                        <Button size="sm" variant="outline" className="w-full">
                          <Download className="h-3 w-3 mr-1" /> Descargar logo 2
                        </Button>
                      </a>
                    </div>
                  )}
                  <div className="rounded-md border p-2 mt-2 text-[11px] text-muted-foreground">
                    Recibe el pedido para subir las muestras de tamaño y tinta/gel. La aprobación la realiza el asesor.
                  </div>
                  <Button
                    size="sm"
                    className="w-full mt-2"
                    disabled={receivingId === o.id}
                    onClick={() => receiveForSample(o)}
                  >
                    {receivingId === o.id ? (
                      <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3 mr-1" />
                    )}
                    Recibir para muestra
                  </Button>
                </CardContent>
              </Card>
              );
            })}
          </div>
        )}
      </TabsContent>

      <TabsContent value="frios">
        <BodyStockGrid items={coldStock} title="Productos Fríos" />
      </TabsContent>

      <TabsContent value="termicos">
        <BodyStockGrid items={thermalStock} title="Productos Térmicos" />
      </TabsContent>

      <TabsContent value="cambios">
        <ProcessChangeLogPanel area="estampacion" title="Historial de cambios — Estampación" />
      </TabsContent>



      <OperatorPromptDialog
        open={!!operatorPrompt}
        title={operatorPrompt?.mode === "start" ? "Iniciar estampación" : "Finalizar estampación"}
        description={operatorPrompt ? `Pedido de ${operatorPrompt.clientName}. Se registrará la hora actual.` : undefined}
        confirmLabel={operatorPrompt?.mode === "start" ? "Iniciar" : "Finalizar"}
        onCancel={() => setOperatorPrompt(null)}
        onConfirm={(name) => {
          if (!operatorPrompt) return;
          if (operatorPrompt.mode === "start") {
            startStamping.mutate({ orderId: operatorPrompt.orderId, operatorName: name });
          } else {
            completeStamping.mutate({ orderId: operatorPrompt.orderId, operatorName: name });
          }
          setOperatorPrompt(null);
        }}
      />
    </Tabs>
    </div>
  );
};

function BodyStockGrid({ items, title }: { items: BodyStockItem[]; title: string }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground text-center py-8">No hay {title.toLowerCase()} registrados.</p>;
  }
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
      {items.map((item) => {
        const color =
          item.available > 10
            ? "text-green-600 bg-green-50 border-green-200"
            : item.available > 0
            ? "text-yellow-600 bg-yellow-50 border-yellow-200"
            : "text-red-600 bg-red-50 border-red-200";
        return (
          <Card key={item.id} className={`${color} border`}>
            <CardContent className="p-3">
              <p className="font-medium text-sm">{item.referencia}</p>
              <p className="font-bold text-lg">{item.available} uds</p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function groupOrdersByPedido(
  orders: ProductionOrder[],
  ctxById: Record<string, OrderLineContext>,
): { key: string; orders: ProductionOrder[] }[] {
  const groups = new Map<string, ProductionOrder[]>();
  for (const o of orders) {
    const ctx = o.order_id ? ctxById[o.order_id] : undefined;
    const key = ctx?.groupKey ?? o.id;
    const arr = groups.get(key) ?? [];
    arr.push(o);
    groups.set(key, arr);
  }
  for (const [, arr] of groups) {
    arr.sort((a, b) => {
      const ai = a.order_id ? ctxById[a.order_id]?.productIndex ?? 99 : 99;
      const bi = b.order_id ? ctxById[b.order_id]?.productIndex ?? 99 : 99;
      return ai - bi;
    });
  }
  return Array.from(groups.entries()).map(([key, list]) => ({ key, orders: list }));
}

function EstampacionOrderCard({
  order,
  lineCtx,
  stageLogs,
  logoRequests,
  logoSourceMap,
  onStart,
  onFinish,
  finishing,
  readOnly = false,
}: {
  order: ProductionOrder;
  lineCtx?: OrderLineContext;
  stageLogs: import("@/hooks/useProductionOrders").ProductionStageLog[];
  logoRequests: LogoRequestInfo[];
  onStart: () => void;
  onFinish: () => void;
  finishing: boolean;
  logoSourceMap?: Record<string, { is_recompra: boolean; logo_source: string | null }>;
  readOnly?: boolean;
}) {
  const queryClient = useQueryClient();
  const badge = STATUS_BADGE[order.stage_status] || STATUS_BADGE.pendiente;

  const bodiesPending = order.current_stage === "produccion_cuerpos";

  // Primero la solicitud enlazada a este pedido; el nombre del cliente solo
  // como respaldo para solicitudes antiguas sin enlace.
  const matchingLogo =
    (order.order_id ? logoRequests.find((lr) => lr.order_id === order.order_id) : undefined) ??
    logoRequests.find(
      (lr) => !lr.order_id && lr.client_name.toLowerCase() === order.client_name.toLowerCase()
    );
  const orderLogoInfo = order.order_id ? logoSourceMap?.[order.order_id] : undefined;
  const logoPendingInDesign =
    !!matchingLogo && !["aprobado", "finalizado"].includes(matchingLogo.status);

  const hasLogo = !!order.logo_file;
  // If there's no matching logo_request, it's a recompra without logo adjustment → treat as approved.
  // Otherwise, require explicit approval.
  const logoApproved =
    !hasLogo ||
    !matchingLogo ||
    matchingLogo.status === "aprobado" ||
    matchingLogo.status === "finalizado";
  const logoUrl = matchingLogo?.adjusted_logo_url || matchingLogo?.original_logo_url;

  const productSuffix =
    lineCtx && lineCtx.productCount > 1
      ? ` · Producto ${lineCtx.productIndex} de ${lineCtx.productCount}${lineCtx.variantLabel ? ` · ${lineCtx.variantLabel}` : ""}`
      : "";

  // Stamping approval status
  const sizeStatus = order.stamp_size_status || "pendiente";
  const inkgelStatus = order.stamp_inkgel_status || "pendiente";

  // Determine the current stamping step
  const canStartProcess = !logoPendingInDesign && (logoApproved || !hasLogo);
  const isInProcess = !readOnly && order.stage_status === "en_proceso";

  // Pedido sin logo: solo muestra de color de gel / escarcha (tamaño no aplica).
  const colorOnly = !readOnly && !order.logo_file;
  const canUpload = !logoPendingInDesign && (isInProcess || colorOnly);

  // Step 1: Size approval needed
  const needsSizeUpload = isInProcess && sizeStatus === "pendiente" && !order.stamp_size_photo_url;
  const sizeWaitingApproval = isInProcess && sizeStatus === "pendiente" && !!order.stamp_size_photo_url;
  const sizeApproved = sizeStatus === "aprobado" || sizeStatus === "finalizado";
  const sizeRejected = sizeStatus === "rechazado";

  // Step 2: Ink/gel approval needed (only after size is approved)
  const needsInkgelUpload = canUpload && sizeApproved && inkgelStatus === "pendiente" && !order.stamp_inkgel_photo_url;
  const inkgelWaitingApproval = canUpload && sizeApproved && inkgelStatus === "pendiente" && !!order.stamp_inkgel_photo_url;
  const inkgelApproved = inkgelStatus === "aprobado";
  const inkgelRejected = inkgelStatus === "rechazado";

  // Can finalize only when both approvals are done
  const canFinalize = isInProcess && sizeApproved && inkgelApproved;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-primary/10 p-2">
              <Paintbrush className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <OrderCodeBadge code={(order as any).order_code} compact />
                {lineCtx && lineCtx.productCount > 1 && (
                  <Badge variant="secondary" className="text-[10px] whitespace-nowrap">
                    Producto {lineCtx.productIndex} de {lineCtx.productCount}
                  </Badge>
                )}
              </div>
              <CardTitle className="text-base mt-1">{order.client_name}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {order.brand === "magical" ? "Magical Warmers" : "Sweatspot"}
              </p>
              {lineCtx?.variantLabel && (
                <p className="text-xs font-medium text-foreground">{lineCtx.variantLabel}</p>
              )}
              <p className="text-xs text-muted-foreground">Asesor: {order.advisor_name || "—"}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {order.stamp_size_status === "finalizado" && order.stamp_inkgel_status === "finalizado" && (
              <Badge variant="outline" className="border-emerald-500 text-emerald-600">
                Estampación finalizada
              </Badge>
            )}
            {logoPendingInDesign && (
              <Badge variant="destructive" className="whitespace-nowrap">
                {orderLogoInfo?.is_recompra ? "Ajuste de logo en Diseño — no revelar" : "Logo nuevo en Diseño — no revelar"}
              </Badge>
            )}
            {!logoPendingInDesign && orderLogoInfo?.is_recompra && orderLogoInfo.logo_source === "reutilizado" && (
              <Badge className="whitespace-nowrap bg-primary/15 text-primary hover:bg-primary/15">
                Recompra — mismo logo
              </Badge>
            )}
            {!logoPendingInDesign && orderLogoInfo?.logo_source === "nuevo" && hasLogo && (
              <Badge variant="outline" className="whitespace-nowrap">Logo nuevo</Badge>
            )}
            <Badge variant={badge.variant}>{badge.label}</Badge>
          </div>
        </div>

      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-md border p-3 text-xs space-y-1">
          <Row label="Cliente" value={order.client_name} />
          <Row label="Asesor" value={order.advisor_name || "—"} />
          {order.delivery_date && (
            <Row label="Fecha de entrega" value={new Date(order.delivery_date).toLocaleDateString()} />
          )}
          <Row label="Molde / Referencia" value={order.molde || order.thermo_size || "-"} />
          <Row label="Cantidad" value={`${order.quantity} uds`} />
          <Row label={(order.ink_count ?? 1) > 1 ? "Color de tinta 1" : "Color de tinta"} value={order.ink_color || "-"} />
          {order.ink_color_2 && <Row label="Color de tinta 2" value={order.ink_color_2} />}
          {order.ink_color_3 && <Row label="Color de tinta 3" value={order.ink_color_3} />}
          {order.glitter_color && <Row label="Color de escarcha" value={order.glitter_color} />}
          {order.brand === "sweatspot" ? (
            <Row label="Color de silicona" value={(order as any).silicone_color || "-"} />
          ) : (
            <Row label="Color de gel" value={order.gel_color || "-"} />
          )}
          {order.logo_file && <Row label="Nombre / Referencia del logo" value={order.logo_file} />}
          {order.observations && <Row label="Observaciones" value={order.observations} />}
        </div>

        {/* Logo section */}
        {logoUrl && (
          <div className="rounded-md border p-3 space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Logo</p>
            <LogoPreview url={logoUrl} alt="Logo del cliente" maxHeightClass="max-h-24" />
            <a href={logoUrl} download target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="outline" className="mt-1">
                <Download className="h-3 w-3 mr-1" /> Descargar logo
              </Button>
            </a>
          </div>
        )}

        {/* Bodies pending warning */}
        {bodiesPending && (
          <Alert className="border-blue-300 bg-blue-50 text-blue-800">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              ⏳ Cuerpos aún en producción. Puedes iniciar el proceso y subir las muestras para aprobación.
            </AlertDescription>
          </Alert>
        )}

        {/* Logo not approved warning */}
        {hasLogo && !logoApproved && (
          <Alert variant="destructive" className="border-yellow-300 bg-yellow-50 text-yellow-800">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              ⚠️ El diseño aún no ha sido aprobado. Espera la aprobación del asesor para iniciar.
            </AlertDescription>
          </Alert>
        )}

        {/* Advisor feedback if rejected */}
        {order.stamp_advisor_feedback && (sizeRejected || inkgelRejected) && (
          <Alert className="border-amber-300 bg-amber-50 text-amber-800">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription className="text-xs">
              Retroalimentación del asesor: {order.stamp_advisor_feedback}
            </AlertDescription>
          </Alert>
        )}

        {/* Stamping approval steps (visible when in process) */}
        {isInProcess && (
          <div className="space-y-3">
            {/* Step 1: Size approval */}
            <StampApprovalStep
              orderId={order.id}
              step="size"
              label={`Paso 1: Aprobación de tamaño de logo${productSuffix}`}
              status={sizeStatus}
              photoUrl={order.stamp_size_photo_url}
              needsUpload={needsSizeUpload || sizeRejected}
              waitingApproval={sizeWaitingApproval}
              approved={sizeApproved}
            />

            {/* Step 2: Ink/gel approval (only shown after size approved) */}
            {sizeApproved && (
              <StampApprovalStep
                orderId={order.id}
                step="inkgel"
                label={`${order.brand === "sweatspot" ? "Paso 2: Aprobación de tinta" : "Paso 2: Aprobación de tinta y gel"}${productSuffix}`}
                status={inkgelStatus}
                photoUrl={order.stamp_inkgel_photo_url}
                needsUpload={needsInkgelUpload || inkgelRejected}
                waitingApproval={inkgelWaitingApproval}
                approved={inkgelApproved}
              />
            )}
          </div>
        )}

        {readOnly && (
          <div className="rounded-md border p-3 space-y-2 text-xs">
            <p className="font-medium text-emerald-700">Estampación finalizada</p>
            {order.stamp_size_photo_url && (
              <img src={order.stamp_size_photo_url} alt="Prueba de tamaño" className="max-h-32 rounded border object-contain" />
            )}
            {order.stamp_inkgel_photo_url && (
              <img src={order.stamp_inkgel_photo_url} alt="Prueba de tinta y gel" className="max-h-32 rounded border object-contain" />
            )}
            <p className="text-muted-foreground">
              Este pedido continúa su proceso en Producción. No requiere acciones de Estampación.
            </p>
          </div>
        )}

        <div className="flex gap-2 pt-1">
          {!readOnly && order.stage_status === "pendiente" && (
            <Button
              size="sm"
              variant="outline"
              onClick={onStart}
              disabled={!canStartProcess}
              title={logoPendingInDesign ? "Logo pendiente en Diseño: no revelar hasta su aprobación" : undefined}
            >
              <Play className="h-3 w-3 mr-1" /> Iniciar proceso
            </Button>
          )}
          {canFinalize && (
            <Button size="sm" onClick={onFinish} disabled={finishing}>
              {finishing ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle2 className="h-3 w-3 mr-1" />}
              {finishing ? "Finalizando..." : "Finalizar estampación"}
            </Button>
          )}
        </div>

        <StageLogsList
          logs={stageLogs}
          stageLabels={{
            produccion_cuerpos: "Producción de Cuerpos",
            estampacion: "Estampación",
            dosificacion: "Dosificación",
            sellado: "Sellado",
            descristalizacion: "Descristalización",
            recorte: "Recorte",
            empaque: "Empaque",
            produccion_tubos: "Producción de tubos",
            elaboracion_esquinas: "Elaboración de esquinas",
            ensamble_cuello: "Ensamble de cuello",
            sello_base: "Sello de base",
            refile: "Refile",
            colocacion_boquilla: "Colocación de boquilla",
          }}
        />
      </CardContent>
    </Card>
  );
}

function StampApprovalStep({
  orderId,
  step,
  label,
  status,
  photoUrl,
  needsUpload,
  waitingApproval,
  approved,
}: {
  orderId: string;
  step: "size" | "inkgel";
  label: string;
  status: string;
  photoUrl: string | null;
  needsUpload: boolean;
  waitingApproval: boolean;
  approved: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const queryClient = useQueryClient();

  const statusColors: Record<string, string> = {
    pendiente: "bg-yellow-100 text-yellow-800 border-yellow-200",
    aprobado: "bg-green-100 text-green-800 border-green-200",
    rechazado: "bg-red-100 text-red-800 border-red-200",
  };

  const statusLabels: Record<string, string> = {
    pendiente: photoUrl ? "Esperando aprobación" : "Pendiente",
    aprobado: "Aprobado ✓",
    rechazado: "Rechazado — Subir nueva foto",
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const ext = file.name.split(".").pop();
      const path = `${orderId}/${step}_${Date.now()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from("stamping-photos")
        .upload(path, file, { upsert: true });
      if (uploadErr) throw uploadErr;

      const { data: urlData } = supabase.storage
        .from("stamping-photos")
        .getPublicUrl(path);

      const column = step === "size" ? "stamp_size_photo_url" : "stamp_inkgel_photo_url";
      const statusCol = step === "size" ? "stamp_size_status" : "stamp_inkgel_status";

      const { error } = await supabase
        .from("production_orders")
        .update({ [column]: urlData.publicUrl, [statusCol]: "pendiente", stamp_advisor_feedback: null } as any)
        .eq("id", orderId);
      if (error) throw error;

      queryClient.invalidateQueries({ queryKey: ["production_orders"] });
      toast.success("Foto subida", { description: "El asesor recibirá la solicitud de aprobación." });
      setDialogOpen(false);
      setFile(null);
    } catch (err: any) {
      toast.error("Error al subir foto", { description: err.message });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={`rounded-lg border p-3 space-y-2 ${statusColors[status] || statusColors.pendiente}`}>
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold">{label}</p>
        <Badge variant="outline" className="text-[10px]">
          {statusLabels[status] || status}
        </Badge>
      </div>

      {/* Show uploaded photo */}
      {photoUrl && (
        <img src={photoUrl} alt={`Foto ${step}`} className="max-h-32 rounded border object-contain" />
      )}

      {/* Upload button */}
      {needsUpload && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" className="gap-1">
              <Camera className="h-3 w-3" /> Subir fotografía
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{label}</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {step === "size"
                  ? "Suba una fotografía de la prueba de tamaño del logo para que el asesor la apruebe."
                  : "Suba una fotografía de la prueba de tinta y gel para que el asesor la apruebe."}
              </p>
              <div className="space-y-1.5">
                <Label>Fotografía *</Label>
                <Input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </div>
              <Button
                className="w-full"
                onClick={handleUpload}
                disabled={uploading || !file}
              >
                {uploading ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Upload className="h-4 w-4 mr-1" />}
                Subir y enviar para aprobación
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}

      {waitingApproval && (
        <p className="text-[10px] italic">Esperando aprobación del asesor...</p>
      )}

      {approved && (
        <div className="flex items-center gap-1 text-green-700 text-xs">
          <CheckCircle2 className="h-3 w-3" /> Aprobado por el asesor
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="text-muted-foreground">{label}:</span>{" "}
      <span className="font-medium text-foreground">{value}</span>
    </div>
  );
}
