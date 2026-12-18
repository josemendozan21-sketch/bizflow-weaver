import { useMemo, useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getOrderBalance, getOrderPaidAmount, isOrderFullyPaid, useOrders, PRODUCTION_STATUS_LABELS, PRODUCTION_STATUS_COLORS, type Order } from "@/hooks/useOrders";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Loader2, Package, Calendar, DollarSign, MapPin, Upload, CheckCircle2, AlertTriangle, FileText, Camera, User, Pencil, Search, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { StampingApprovals } from "./StampingApprovals";
import { useAuth } from "@/contexts/AuthContext";
import { PaymentsList } from "./PaymentsList";
import { AddPaymentDialog } from "./AddPaymentDialog";
import { PendingProofPanel } from "./PendingProofPanel";
import { OrderShippingPanel } from "./OrderShippingPanel";

import { matchesQuery } from "@/lib/search";
import { useOrderCharges } from "@/hooks/useOrderCharges";
import OrderChargesEditor from "./OrderChargesEditor";
import OrderChangeLogPanel from "./OrderChangeLogPanel";
import { AddLogoToOrder } from "./AddLogoToOrder";
import OrderCodeBadge from "@/components/common/OrderCodeBadge";
import DeliveryProgressBadge from "@/components/common/DeliveryProgressBadge";


const STAGE_ORDER = [
  "pendiente",
  "diseno",
  "produccion_cuerpos",
  "estampacion",
  "dosificacion",
  "sellado",
  "recorte",
  "empaque",
  "listo",
  "despachado",
  "entregado",
];

function getStageProgress(status: string): number {
  const idx = STAGE_ORDER.indexOf(status);
  if (idx === -1) return 0;
  return Math.round(((idx + 1) / STAGE_ORDER.length) * 100);
}

function getFriendlyStageLabel(status: string, order: Order): string {
  if (status === "listo" && order.sale_type === "mayor" && !isOrderFullyPaid(order)) {
    return "Listo — Pendiente aprobación de pago";
  }

  const inProgressStages: Record<string, string> = {
    pendiente: "Pendiente de inicio",
    diseno: "En producción — Diseño de logo",
    produccion_cuerpos: "En producción — Fabricación de cuerpos",
    estampacion: "En producción — Estampación",
    dosificacion: "En producción — Dosificación",
    sellado: "En producción — Sellado",
    recorte: "En producción — Recorte",
    empaque: "En producción — Empaque",
    listo: "Listo para despacho",
    despachado: "Despachado",
    entregado: "Entregado",
  };

  return inProgressStages[status] || PRODUCTION_STATUS_LABELS[status] || status;
}

/** Etapas de producción para subagrupar pedidos en la tab "En producción" */
const PRODUCTION_STAGE_GROUPS: { key: string; label: string }[] = [
  { key: "pendiente", label: "Pendiente de inicio" },
  { key: "diseno", label: "Diseño de logo" },
  { key: "produccion_cuerpos", label: "Producción de cuerpos" },
  { key: "estampacion", label: "Estampación" },
  { key: "dosificacion", label: "Dosificación" },
  { key: "sellado", label: "Sellado" },
  { key: "recorte", label: "Recorte" },
  { key: "empaque", label: "Empaque" },
];

type OrderCategory = "action" | "production" | "ready" | "dispatched" | "delivered" | "cancelados";

function categorizeOrder(o: Order): OrderCategory {
  // Un pedido cancelado no es trabajo pendiente ni cobro: va a su propia pestaña.
  if (o.production_status === "cancelado") return "cancelados";
  // Devuelto cuenta como histórico
  if (o.returned_at) return "delivered";
  if (o.production_status === "entregado") return "delivered";
  if (o.production_status === "despachado") return "dispatched";
  if (o.production_status === "listo") {
    // Mayor sin pago confirmado => acción del asesor
    if (o.sale_type === "mayor" && !isOrderFullyPaid(o)) return "action";
    return "ready";
  }
  return "production";
}

interface OrderGroup {
  key: string;
  clientName: string;
  city: string | null;
  brand: string;
  saleType: string;
  items: Order[];
  totalUnits: number;
  totalAmount: number;
  totalAbono: number;
  oldestCreatedAt: string;
  newestCreatedAt: string;
  category: OrderCategory;
  representative: Order; // para mostrar progreso, fecha de entrega, etc.
}

function groupOrders(orders: Order[]): OrderGroup[] {
  const map = new Map<string, OrderGroup>();
  for (const o of orders) {
    const minuteBucket = o.created_at.slice(0, 16); // YYYY-MM-DDTHH:mm
    const key = `${o.client_name || ""}|${o.client_city || ""}|${o.sale_type || ""}|${o.brand || ""}|${minuteBucket}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        clientName: o.client_name,
        city: o.client_city,
        brand: o.brand,
        saleType: o.sale_type,
        items: [],
        totalUnits: 0,
        totalAmount: 0,
        totalAbono: 0,
        oldestCreatedAt: o.created_at,
        newestCreatedAt: o.created_at,
        category: categorizeOrder(o),
        representative: o,
      };
      map.set(key, g);
    }
    g.items.push(o);
    g.totalUnits += Number(o.quantity) || 0;
    const lineTotal = Number(o.total_amount) || 0;
    g.totalAmount += lineTotal;
    if (isOrderFullyPaid(o)) {
      // Fully paid lines always contribute their own line total.
      g.totalAbono += lineTotal;
    } else {
      // Per-line abono: each line stores its own portion of the deposit
      // (the asesor splits the cliente's abono across the lines of the
      // pedido). Sum them straight without deduping by proof_url, since
      // multi-line orders share the same proof but each line's abono is
      // independent.
      g.totalAbono += Number(o.abono) || 0;
    }
    if (o.created_at < g.oldestCreatedAt) g.oldestCreatedAt = o.created_at;
    if (o.created_at > g.newestCreatedAt) g.newestCreatedAt = o.created_at;
  }
  // Recalcular categoría del grupo: prioridad action > production > ready > dispatched > delivered
  const priority: Record<OrderCategory, number> = {
    action: 0, production: 1, ready: 2, dispatched: 3, delivered: 4, cancelados: 5,
  };
  for (const g of map.values()) {
    g.category = g.items
      .map(categorizeOrder)
      .reduce((a, b) => (priority[a] <= priority[b] ? a : b));
    // Representative: el de menor prioridad (más activo)
    g.representative = g.items.reduce((a, b) =>
      priority[categorizeOrder(a)] <= priority[categorizeOrder(b)] ? a : b
    );
  }
  return Array.from(map.values());
}

export function MisPedidos() {
  const { user, role } = useAuth();
  const { data: orders = [], isLoading } = useOrders();
  const [activeTab, setActiveTab] = useState<OrderCategory>("production");
  const [hasUserSelectedTab, setHasUserSelectedTab] = useState(false);
  const [search, setSearch] = useState("");
  const [brandFilter, setBrandFilter] = useState<string>("all");
  const [saleTypeFilter, setSaleTypeFilter] = useState<string>("all");
  const [advisorFilter, setAdvisorFilter] = useState<string>("all");
  const [dateRange, setDateRange] = useState<string>("all"); // all | 30 | 90 | old
  const [monthFilter, setMonthFilter] = useState<string>("all"); // all | YYYY-MM

  const isAdmin = role === "admin";

  // Meses disponibles según los pedidos cargados (historial completo)
  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) set.add(o.created_at.slice(0, 7));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [orders]);

  const advisorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders) {
      if (o.advisor_id && o.advisor_name) map.set(o.advisor_id, o.advisor_name);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [orders]);

  // Fetch production orders to get finished product photos
  const { data: productionOrders = [] } = useQuery({
    queryKey: ["production_orders_for_advisor", user?.id],
    enabled: !!user,
    queryFn: async () => {
      return fetchAllRows<any>((f, t) =>
        supabase
          .from("production_orders")
          .select("order_id, finished_photo_url, packager_name, final_count")
          .not("finished_photo_url", "is", null)
          .order("id")
          .range(f, t),
      );
    },
  });

  // Estado de estampación por producto (línea) para mostrar avance por producto
  const { data: stampingRows = [] } = useQuery({
    queryKey: ["stamping_status_for_advisor", user?.id],
    enabled: !!user,
    queryFn: async () => {
      return fetchAllRows<any>((f, t) =>
        supabase
          .from("production_orders")
          .select(
            "order_id, stamp_size_photo_url, stamp_size_status, stamp_inkgel_photo_url, stamp_inkgel_status"
          )
          .order("id")
          .range(f, t),
      );
    },
  });

  const stampingMap = new Map(
    stampingRows
      .filter((r: any) => r.order_id)
      .map((r: any) => [
        r.order_id as string,
        {
          sizePhotoUrl: r.stamp_size_photo_url as string | null,
          sizeStatus: (r.stamp_size_status as string | null) || "pendiente",
          inkgelPhotoUrl: r.stamp_inkgel_photo_url as string | null,
          inkgelStatus: (r.stamp_inkgel_status as string | null) || "pendiente",
        },
      ])
  );

  // Map order_id -> completion info
  const completionMap = new Map(
    productionOrders
      .filter((po) => po.order_id)
      .map((po) => [po.order_id, { photoUrl: po.finished_photo_url, packagerName: po.packager_name, finalCount: po.final_count }])
  );

  // Filtros + agrupación
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const days = (n: number) => n * 24 * 60 * 60 * 1000;
    return orders.filter((o) => {
      if (brandFilter !== "all" && o.brand !== brandFilter) return false;
      if (saleTypeFilter !== "all" && o.sale_type !== saleTypeFilter) return false;
      if (isAdmin && advisorFilter !== "all" && o.advisor_id !== advisorFilter) return false;
      if (monthFilter !== "all" && o.created_at.slice(0, 7) !== monthFilter) return false;
      if (dateRange !== "all") {
        const created = new Date(o.created_at).getTime();
        const ageMs = now - created;
        if (dateRange === "30" && ageMs > days(30)) return false;
        if (dateRange === "90" && ageMs > days(90)) return false;
        if (dateRange === "old" && ageMs <= days(90)) return false;
      }
      return matchesQuery(
        [o.order_code, o.client_name, o.client_nit, o.product, o.advisor_name, o.brand],
        q,
      );
    });
  }, [orders, search, brandFilter, saleTypeFilter, advisorFilter, dateRange, monthFilter, isAdmin]);

  const groups = useMemo(() => groupOrders(filteredOrders), [filteredOrders]);

  const counts = useMemo(() => {
    const c: Record<OrderCategory, number> = { action: 0, production: 0, ready: 0, dispatched: 0, delivered: 0, cancelados: 0 };
    for (const g of groups) c[g.category]++;
    return c;
  }, [groups]);

  // Auto-seleccionar la primera pestaña con items para que el asesor vea sus pedidos
  // recién creados (p. ej. ventas al detal entran como "Listos") sin tener que adivinar.
  useEffect(() => {
    if (hasUserSelectedTab) return;
    if (counts[activeTab] > 0) return;
    const order: OrderCategory[] = ["action", "production", "ready", "dispatched", "delivered"];
    const firstWithItems = order.find((c) => counts[c] > 0);
    if (firstWithItems && firstWithItems !== activeTab) {
      setActiveTab(firstWithItems);
    }
  }, [counts, activeTab, hasUserSelectedTab]);

  // Pestaña por defecto: si hay acción requerida, abrir esa; si no, producción.
  // (solo en el render inicial; no se cambia automáticamente después)
  const visibleGroups = useMemo(
    () => groups
      .filter((g) => g.category === activeTab)
      .sort((a, b) => b.newestCreatedAt.localeCompare(a.newestCreatedAt)),
    [groups, activeTab]
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          No tienes pedidos registrados aún.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Buscador + filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={isAdmin ? "Buscar por cliente, NIT, producto o asesor..." : "Buscar por cliente, NIT o producto..."}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <Select value={brandFilter} onValueChange={setBrandFilter}>
          <SelectTrigger className="w-full sm:w-[160px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las marcas</SelectItem>
            <SelectItem value="magical">Magical Warmers</SelectItem>
            <SelectItem value="sweatspot">Sweatspot</SelectItem>
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          value={saleTypeFilter}
          onValueChange={(v) => v && setSaleTypeFilter(v)}
          className="bg-muted rounded-md p-1 h-9"
        >
          <ToggleGroupItem value="all" className="text-xs h-7 px-3">Todas</ToggleGroupItem>
          <ToggleGroupItem value="mayor" className="text-xs h-7 px-3">Al por mayor</ToggleGroupItem>
          <ToggleGroupItem value="menor" className="text-xs h-7 px-3">Al detal</ToggleGroupItem>
        </ToggleGroup>
        {isAdmin && (
          <Select value={advisorFilter} onValueChange={setAdvisorFilter}>
            <SelectTrigger className="w-full sm:w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los asesores</SelectItem>
              {advisorOptions.map(([id, name]) => (
                <SelectItem key={id} value={id}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={dateRange} onValueChange={setDateRange}>
          <SelectTrigger className="w-full sm:w-[170px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las fechas</SelectItem>
            <SelectItem value="30">Últimos 30 días</SelectItem>
            <SelectItem value="90">Últimos 90 días</SelectItem>
            <SelectItem value="old">Pedidos antiguos (+90 días)</SelectItem>
          </SelectContent>
        </Select>
        <Select value={monthFilter} onValueChange={setMonthFilter}>
          <SelectTrigger className="w-full sm:w-[190px]"><SelectValue placeholder="Mes" /></SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="all">Todos los meses</SelectItem>
            {monthOptions.map((m) => {
              const [y, mo] = m.split("-");
              const label = new Date(Number(y), Number(mo) - 1, 1).toLocaleDateString("es-CO", {
                month: "long",
                year: "numeric",
              });
              return (
                <SelectItem key={m} value={m}>
                  {label.charAt(0).toUpperCase() + label.slice(1)}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      <PendingProofPanel orders={filteredOrders} isAdmin={isAdmin} />

      <Tabs value={activeTab} onValueChange={(v) => { setHasUserSelectedTab(true); setActiveTab(v as OrderCategory); }}>
        <TabsList className="flex flex-wrap h-auto">
          <TabsTrigger value="action" className="gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" />
            Acción requerida
            <Badge variant={counts.action > 0 ? "destructive" : "secondary"} className="ml-1">{counts.action}</Badge>
          </TabsTrigger>
          <TabsTrigger value="production" className="gap-1.5">
            En producción
            <Badge variant="secondary" className="ml-1">{counts.production}</Badge>
          </TabsTrigger>
          <TabsTrigger value="ready" className="gap-1.5">
            Listos
            <Badge variant="secondary" className="ml-1">{counts.ready}</Badge>
          </TabsTrigger>
          <TabsTrigger value="dispatched" className="gap-1.5">
            Despachados
            <Badge variant="secondary" className="ml-1">{counts.dispatched}</Badge>
          </TabsTrigger>
          <TabsTrigger value="delivered" className="gap-1.5">
            Entregados
            <Badge variant="secondary" className="ml-1">{counts.delivered}</Badge>
          </TabsTrigger>
          <TabsTrigger value="cancelados" className="gap-1.5">
            Cancelados
            <Badge variant="secondary" className="ml-1">{counts.cancelados}</Badge>
          </TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab} className="mt-4">
          {visibleGroups.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground text-sm">
                No hay pedidos en esta categoría.
              </CardContent>
            </Card>
          ) : activeTab === "production" ? (
            <div className="space-y-6">
              {PRODUCTION_STAGE_GROUPS.map((stage) => {
                const stageGroups = visibleGroups.filter(
                  (g) => g.representative.production_status === stage.key
                );
                if (stageGroups.length === 0) return null;
                return (
                  <div key={stage.key} className="space-y-2">
                    <div className="flex items-center gap-2 sticky top-0 bg-background/95 backdrop-blur py-1 z-10">
                      <h3 className="text-sm font-semibold text-foreground">{stage.label}</h3>
                      <Badge variant="secondary">{stageGroups.length}</Badge>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      {stageGroups.map((g) => (
                        <OrderGroupCard key={g.key} group={g} completionMap={completionMap} stampingMap={stampingMap} />
                      ))}
                    </div>
                  </div>
                );
              })}
              {/* Cualquier pedido cuya etapa no esté listada */}
              {(() => {
                const known = new Set(PRODUCTION_STAGE_GROUPS.map((s) => s.key));
                const others = visibleGroups.filter(
                  (g) => !known.has(g.representative.production_status)
                );
                if (others.length === 0) return null;
                return (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">Otros</h3>
                      <Badge variant="secondary">{others.length}</Badge>
                    </div>
                    <div className="grid gap-4 md:grid-cols-2">
                      {others.map((g) => (
                        <OrderGroupCard key={g.key} group={g} completionMap={completionMap} stampingMap={stampingMap} />
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {visibleGroups.map((g) => (
                <OrderGroupCard key={g.key} group={g} completionMap={completionMap} stampingMap={stampingMap} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Stamping approval requests */}
      <StampingApprovals />
    </div>
  );
}

function OrderGroupCard({
  group,
  completionMap,
  stampingMap,
}: {
  group: OrderGroup;
  completionMap: Map<string, { photoUrl: string | null; packagerName: string | null; finalCount: number | null }>;
  stampingMap: Map<string, StampingLineStatus>;
}) {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const rep = group.representative;
  const progress = getStageProgress(rep.production_status);
  const friendlyLabel = getFriendlyStageLabel(rep.production_status, rep);
  const needsPaymentAction = group.category === "action";
  const isCancelled = group.category === "cancelados";
  const isMultiLine = group.items.length > 1;
  const saldo = Math.max(group.totalAmount - group.totalAbono, 0);

  // Foto(s) de producto finalizado para cualquier línea del grupo
  const completionInfos = group.items
    .map((it) => {
      const c = completionMap.get(it.id);
      if (!c) return null;
      const label = [it.product, it.gel_color ? `Gel ${it.gel_color}` : null, it.silicone_color ? `Silicona ${it.silicone_color}` : null]
        .filter(Boolean)
        .join(" · ");
      return { ...c, label };
    })
    .filter((c): c is { photoUrl: string | null; packagerName: string | null; finalCount: number | null; label: string } => !!c);

  const creditItems = group.items.filter((it) => it.is_credit);
  const hasCredit = creditItems.length > 0;
  // Bloque de abonos: crédito, o cualquier línea al por mayor con saldo pendiente
  // (también después del despacho, para que el asesor pueda subir el comprobante).
  const paymentItems = group.items.filter(
    (it) => it.is_credit || (it.sale_type === "mayor" && !isOrderFullyPaid(it)),
  );

  const handleDeleteGroup = async () => {
    const ids = group.items.map((it) => it.id);
    const confirmMsg = ids.length > 1
      ? `¿Eliminar ${ids.length} pedidos de ${group.clientName}? Esta acción no se puede deshacer.`
      : `¿Eliminar el pedido de ${group.clientName}? Esta acción no se puede deshacer.`;
    if (!confirm(confirmMsg)) return;
    const { error } = await supabase.from("orders").delete().in("id", ids);
    if (error) {
      toast.error("No se pudo eliminar", { description: error.message });
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["production_orders"] });
    toast.success(ids.length > 1 ? "Pedidos eliminados" : "Pedido eliminado");
  };

  return (
    <Card className={`overflow-hidden ${needsPaymentAction ? "ring-2 ring-amber-400" : ""}`}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-1 mb-1">
              {group.items.slice(0, 4).map((it) => (
                <span key={it.id} className="inline-flex items-center gap-1">
                  <OrderCodeBadge
                    code={it.order_code}
                    lineIndex={it.line_index}
                    lineCount={it.line_count}
                    compact
                  />
                  <DeliveryProgressBadge
                    quantity={it.quantity}
                    delivered={it.delivered_quantity}
                    compact
                  />
                </span>
              ))}
              {group.items.length > 4 && (
                <span className="text-[10px] text-muted-foreground">+{group.items.length - 4} más</span>
              )}
            </div>
            <CardTitle className="text-base">{group.clientName}</CardTitle>
            <p className="text-sm text-muted-foreground">
              {group.brand === "magical" ? "Magical Warmers" : "Sweatspot"} · {group.saleType === "mayor" ? "Al por mayor" : "Al por menor"}
              {isMultiLine && <> · <span className="font-medium">{group.items.length} líneas</span></>}
            </p>
          </div>
          <Badge className={PRODUCTION_STATUS_COLORS[rep.production_status] || "bg-muted text-muted-foreground"}>
            {PRODUCTION_STATUS_LABELS[rep.production_status] || rep.production_status}
          </Badge>
        </div>
        {hasCredit && (
          <div className="flex items-center gap-2 mt-1">
            <Badge className="bg-purple-100 text-purple-800 hover:bg-purple-100">Crédito</Badge>
            {creditItems[0].payment_due_date && (
              <span className="text-xs text-muted-foreground">
                Vence: {format(new Date(creditItems[0].payment_due_date), "d MMM yyyy", { locale: es })}
              </span>
            )}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Envío del pedido (solo mayoreo, antes del despacho) */}
        {!isCancelled &&
          group.items
            .filter((o) => o.sale_type === "mayor" && !o.dispatched_at)
            .map((o) => (
              <OrderShippingPanel key={`ship-${o.id}`} order={o} />
            ))}

        {/* Payment action banner */}
        {needsPaymentAction && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center gap-2 text-amber-800 font-medium text-sm">
              <AlertTriangle className="h-4 w-4" />
              Acción requerida: Confirmar pago del excedente
            </div>
            <p className="text-xs text-amber-700">
              Este pedido está listo en producción. Solicita el saldo restante al cliente y sube el soporte de pago para autorizar el despacho.
            </p>
            <div className="text-sm font-medium text-amber-900">
              Saldo pendiente: ${saldo.toLocaleString("es-CO")}
            </div>
            {/* Una confirmación de pago por línea pendiente */}
            {group.items
              .filter((o) => o.production_status === "listo" && o.sale_type === "mayor" && !isOrderFullyPaid(o))
              .map((o) => (
                <PaymentConfirmDialog key={o.id} order={o} />
              ))}
          </div>
        )}

        {/* Already confirmed badge */}
        {!needsPaymentAction && rep.production_status === "listo" && rep.sale_type === "mayor" && isOrderFullyPaid(rep) && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-2 flex items-center gap-2 text-green-800 text-sm">
            <CheckCircle2 className="h-4 w-4" />
            Pago confirmado — Listo para despacho por logística
          </div>
        )}

        {/* Invoice file download (cualquier línea con factura) */}
        {group.items.find((o) => o.invoice_file_url) && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-2 flex items-center justify-between text-sm">
            <div className="flex items-center gap-2 text-blue-800">
              <FileText className="h-4 w-4" />
              <span className="font-medium">Factura disponible</span>
            </div>
            <a
              href={group.items.find((o) => o.invoice_file_url)!.invoice_file_url!}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button size="sm" variant="outline" className="h-7 text-xs">Descargar</Button>
            </a>
          </div>
        )}

        {/* Estado de estampación por producto */}
        <StampingByProduct items={group.items} stampingMap={stampingMap} />

        {/* Foto(s) producto finalizado */}
        {completionInfos.some((c) => c.photoUrl) && (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Camera className="h-4 w-4 text-primary" />
              Producto finalizado
              {completionInfos.length > 1 && (
                <span className="text-xs text-muted-foreground font-normal">
                  ({completionInfos.filter((c) => c.photoUrl).length} de {group.items.length} fotos)
                </span>
              )}
            </div>
            <div className={completionInfos.length > 1 ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : ""}>
              {completionInfos.filter((c) => c.photoUrl).map((c, i) => (
                <div key={i} className="space-y-1">
                  {isMultiLine && c.label && (
                    <div className="text-xs font-medium text-foreground truncate">{c.label}</div>
                  )}
                  <a href={c.photoUrl!} target="_blank" rel="noopener noreferrer">
                    <img src={c.photoUrl!} alt={c.label || "Producto finalizado"} className="rounded-md max-h-48 w-full object-cover cursor-pointer hover:opacity-90 transition-opacity" />
                  </a>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {c.packagerName && (
                      <div className="flex items-center gap-1 text-muted-foreground">
                        <User className="h-3 w-3" />
                        Empacó: <span className="font-medium text-foreground">{c.packagerName}</span>
                      </div>
                    )}
                    {c.finalCount && (
                      <div className="flex items-center gap-1 text-muted-foreground">
                        <Package className="h-3 w-3" />
                        Conteo: <span className="font-medium text-foreground">{c.finalCount} uds</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">{friendlyLabel}</span>
            <span className="text-muted-foreground">{progress}%</span>
          </div>
          <Progress value={progress} className="h-2" />
        </div>

        {/* Líneas del pedido */}
        <div className="space-y-1.5 rounded-md border bg-muted/20 p-2">
          {group.items.map((it) => {
            const unit = Number(it.unit_price) || (it.quantity ? (Number(it.total_amount) || 0) / it.quantity : 0);
            const lineTotal = unit * (Number(it.quantity) || 0);
            return (
              <div key={it.id} className="flex items-start justify-between gap-2 text-sm">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Package className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="truncate">{it.product}</span>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-muted-foreground">{it.quantity} uds {unit > 0 && <span>× ${Math.round(unit).toLocaleString("es-CO")}</span>}</div>
                  {lineTotal > 0 && (
                    <div className="text-xs text-foreground font-medium">${Math.round(lineTotal).toLocaleString("es-CO")}</div>
                  )}
                </div>
              </div>
            );
          })}
          <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 border-t">
            <span>Total del pedido</span>
            <span className="font-medium text-foreground">{group.totalUnits} uds</span>
          </div>
        </div>

        {group.totalAmount > 0 && (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <DollarSign className="h-3.5 w-3.5" />
              <span>Total: ${group.totalAmount.toLocaleString("es-CO")}</span>
            </div>
            {group.totalAbono > 0 && (
              <div className="text-right text-muted-foreground">
                Abono: ${group.totalAbono.toLocaleString("es-CO")}
              </div>
            )}
          </div>
        )}

        {!isCancelled && saldo > 0 && group.totalAmount > 0 && (
          <div className="text-xs text-right">
            <span className="text-muted-foreground">Saldo pendiente: </span>
            <span className="font-medium text-destructive">${saldo.toLocaleString("es-CO")}</span>
          </div>
        )}

        {group.city && (
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5" />
            <span>{group.city}</span>
          </div>
        )}

        {rep.delivery_date && (
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" />
            <span>Entrega: {format(new Date(rep.delivery_date), "d MMM yyyy", { locale: es })}</span>
          </div>
        )}

        {group.items.some((it) => it.logo_url) && (
          <div className="text-xs text-primary">🎨 Solicitud de diseño vinculada</div>
        )}

        {!isCancelled &&
          paymentItems.map((it) => (
            <CreditPaymentsBlock key={it.id} order={it} showHeader={paymentItems.length > 1} />
          ))}

        <div className="flex items-center justify-between text-xs text-muted-foreground pt-2 border-t">
          <span>{rep.advisor_name}</span>
          <span>{format(new Date(group.oldestCreatedAt), "d MMM yyyy HH:mm", { locale: es })}</span>
        </div>

        {/* Editar: una por línea si son varias, una sola si es única */}
        {isMultiLine ? (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Editar línea:</p>
            {group.items.map((it) => (
              <EditOrderDialog key={it.id} order={it} label={`${it.product} — ${it.quantity} uds`} />
            ))}
          </div>
        ) : (
          <EditOrderDialog order={group.items[0]} />
        )}

        {role === "admin" && (
          <Button
            size="sm"
            variant="outline"
            className="w-full text-destructive hover:text-destructive hover:bg-destructive/10"
            onClick={handleDeleteGroup}
          >
            <Trash2 className="h-3.5 w-3.5 mr-1" />
            {isMultiLine ? `Eliminar pedidos (${group.items.length})` : "Eliminar pedido"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function PaymentConfirmDialog({ order }: { order: Order }) {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [proofUrl, setProofUrl] = useState(order.payment_proof_url || "");
  const [file, setFile] = useState<File | null>(null);
  const queryClient = useQueryClient();

  const handleUploadAndConfirm = async () => {
    setUploading(true);
    try {
      let finalProofUrl = proofUrl;

      if (file) {
        const ext = file.name.split(".").pop();
        const path = `${order.id}/soporte_pago_final.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from("payment-proofs")
          .upload(path, file, { upsert: true });
        if (uploadErr) throw uploadErr;

        const { data: urlData } = supabase.storage
          .from("payment-proofs")
          .getPublicUrl(path);
        finalProofUrl = urlData.publicUrl;
      }

      if (!finalProofUrl && !file) {
        toast.error("Debes subir el soporte de pago");
        setUploading(false);
        return;
      }

      // Registrar el saldo pendiente como pago real (no solo la bandera)
      const pendiente = getOrderBalance(order);
      if (pendiente > 0) {
        const { error: payErr } = await supabase.from("order_payments" as any).insert({
          order_id: order.id,
          amount: pendiente,
          payment_date: new Date().toISOString().slice(0, 10),
          proof_url: finalProofUrl,
          notes: "Saldo final confirmado por el asesor",
        } as any);
        if (payErr) throw payErr;
      }

      const { error } = await supabase.from("orders").update({
        payment_complete: true,
        payment_proof_url: finalProofUrl,
        abono: Number(order.total_amount) || 0,
        // El saldo cobrado incluyó el envío: queda como pagado dentro de los anticipos
        ...(order.shipping_payment_mode === "por_cobrar" ? { shipping_payment_mode: "incluido_anticipos" } : {}),
      } as never).eq("id", order.id);

      if (error) throw error;


      queryClient.invalidateQueries({ queryKey: ["orders"] });
      toast.success("Pago confirmado", { description: "El pedido ahora está disponible para despacho en logística." });
      setOpen(false);
    } catch (err: any) {
      toast.error("Error al confirmar pago", { description: err.message });
    } finally {
      setUploading(false);
    }
  };

  const saldo = getOrderBalance(order);
  const shippingUndefined = (order.shipping_payment_mode || "pendiente") === "pendiente";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="w-full">
          <Upload className="h-4 w-4 mr-1" /> Subir soporte y confirmar pago
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirmar pago completo</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="bg-muted/50 rounded-lg p-3 text-sm space-y-1">
            <p className="flex items-center gap-2"><strong>Pedido:</strong> <OrderCodeBadge code={order.order_code} orderId={order.id} lineIndex={order.line_index} lineCount={order.line_count} compact /></p>
            <p><strong>Cliente:</strong> {order.client_name}</p>
            <p><strong>Producto:</strong> {order.product} — {order.quantity} uds</p>
            <p><strong>Total:</strong> ${Number(order.total_amount).toLocaleString("es-CO")}</p>
            <p><strong>Abono:</strong> ${Number(order.abono).toLocaleString("es-CO")}</p>
            <p className="font-semibold text-destructive">Saldo pendiente: ${saldo.toLocaleString("es-CO")}</p>
          </div>

          {shippingUndefined && (
            <div className="space-y-2">
              <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                Antes de autorizar el despacho debes definir el envío: contraentrega, por cobrar o ya incluido en los
                anticipos. Así Logística sabe si cobra el flete.
              </div>
              <OrderShippingPanel order={order} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Soporte de pago del excedente *</Label>
            <Input
              type="file"
              accept="image/*,.pdf"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
            <p className="text-xs text-muted-foreground">Imagen o PDF del comprobante de pago</p>
          </div>

          <Button
            className="w-full"
            onClick={handleUploadAndConfirm}
            disabled={uploading || !file || shippingUndefined}
          >
            {uploading ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
            Confirmar pago y autorizar despacho
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CreditPaymentsBlock({ order, showHeader }: { order: Order; showHeader: boolean }) {
  const { role } = useAuth();
  const queryClient = useQueryClient();
  const total = Number(order.total_amount) || 0;
  const paid = Number(order.abono) || 0;
  const balance = Math.max(total - paid, 0);

  const canEditDueDate =
    role === "admin" || role === "contabilidad" || role === "asesor_comercial";

  const handleDueDateChange = async (val: string) => {
    const { error } = await supabase
      .from("orders")
      .update({ payment_due_date: val || null })
      .eq("id", order.id);
    if (error) {
      toast.error("No se pudo actualizar la fecha", { description: error.message });
      return;
    }
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    toast.success("Fecha de pago actualizada");
  };

  const isCredit = !!order.is_credit;
  const dispatchedWithBalance =
    balance > 0 && ["despachado", "entregado"].includes(order.production_status);

  return (
    <div
      className={`rounded-lg border p-3 space-y-2 ${
        isCredit ? "border-purple-200 bg-purple-50/50" : "border-border bg-muted/40"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={`text-xs font-semibold ${isCredit ? "text-purple-900" : "text-foreground"}`}>
          {showHeader ? `Abonos — ${order.product}` : "Abonos del pedido"}
        </p>
        <AddPaymentDialog orderId={order.id} pendingBalance={balance} />
      </div>
      {dispatchedWithBalance && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-800">
          Pendiente de regularizar: este pedido ya salió y todavía registra saldo. Sube el comprobante del pago
          faltante o pide a Contabilidad que ajuste el valor.
        </div>
      )}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div>
          <div className="text-muted-foreground">Total</div>
          <div className="font-medium">${total.toLocaleString("es-CO")}</div>
        </div>
        <div>
          <div className="text-muted-foreground">Pagado</div>
          <div className="font-medium text-green-700">${paid.toLocaleString("es-CO")}</div>
        </div>
        <div>
          <div className="text-muted-foreground">Saldo</div>
          <div className={`font-medium ${balance > 0 ? "text-destructive" : "text-green-700"}`}>
            ${balance.toLocaleString("es-CO")}
          </div>
        </div>
      </div>
      {isCredit && canEditDueDate && (
        <div className="flex items-center gap-2 text-xs">
          <Label className="text-xs">Fecha pactada de pago:</Label>
          <Input
            type="date"
            className="h-7 w-auto text-xs"
            defaultValue={order.payment_due_date || ""}
            onBlur={(e) => {
              if (e.target.value !== (order.payment_due_date || "")) {
                handleDueDateChange(e.target.value);
              }
            }}
          />
        </div>
      )}
      <PaymentsList orderId={order.id} total={total} />
    </div>
  );
}

const COLOR_OPTIONS = [
  "No Aplica",
  "Azul",
  "Azul claro",
  "Aguamarina",
  "Agua Marina",
  "Rojo",
  "Verde",
  "Verde lima",
  "Verde militar",
  "Negro",
  "Blanco",
  "Transparente",
  "Amarillo",
  "Rosado",
  "Morado",
  "Naranja",
  "Gris",
];

const LOCKED_STATUSES = ["despachado", "entregado"];

function EditOrderDialog({ order, label }: { order: Order; label?: string }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();

  const isLocked = LOCKED_STATUSES.includes(order.production_status);

  // Parse extra cost from observations if present (format: [Costos adicionales: $X - desc])
  const parseExtras = (obs: string | null) => {
    if (!obs) return { extraCost: 0, extraDesc: "", baseObs: "" };
    const match = obs.match(/\[Costos adicionales: \$([0-9.,]+)(?: - ([^\]]+))?\]\s*/);
    if (match) {
      return {
        extraCost: Number(match[1].replace(/[.,]/g, "")) || 0,
        extraDesc: match[2] || "",
        baseObs: obs.replace(match[0], "").trim(),
      };
    }
    return { extraCost: 0, extraDesc: "", baseObs: obs };
  };

  const initialExtras = parseExtras(order.observations);

  const [gelColor, setGelColor] = useState(order.gel_color || "");
  const [inkColor, setInkColor] = useState(order.ink_color || "");
  const [siliconeColor, setSiliconeColor] = useState(order.silicone_color || "");
  const [personalization, setPersonalization] = useState(order.personalization || "");
  const [observations, setObservations] = useState(initialExtras.baseObs);
  const [extraCost, setExtraCost] = useState<number>(initialExtras.extraCost);
  const [extraDesc, setExtraDesc] = useState(initialExtras.extraDesc);
  const [deliveryDate, setDeliveryDate] = useState(order.delivery_date || "");
  const [quantity, setQuantity] = useState<number>(Number(order.quantity) || 1);
  // El valor unitario NUNCA se recalcula solo: si el pedido lo tiene guardado se
  // respeta tal cual. Solo cuando falta se estima a partir del total (y se avisa).
  const hasStoredUnitPrice = Number(order.unit_price) > 0;
  const derivedUnitPrice =
    Number(order.quantity) > 0
      ? Math.round(((Number(order.total_amount) || 0) - (initialExtras.extraCost || 0)) / Number(order.quantity))
      : 0;
  const initialUnitPrice = hasStoredUnitPrice ? Number(order.unit_price) : derivedUnitPrice;
  const [unitPrice, setUnitPrice] = useState<number>(initialUnitPrice);
  const { data: charges = [] } = useOrderCharges(order.id);
  const chargesTotal = charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const newBaseTotal = (Number(unitPrice) || 0) * (Number(quantity) || 0);
  const newTotalPreview = newBaseTotal + (Number(extraCost) || 0) + chargesTotal;

  const handleSave = async () => {
    setSaving(true);
    try {
      // Rebuild observations with extras tag if any
      let finalObs = observations.trim();
      if (extraCost > 0) {
        const tag = `[Costos adicionales: $${extraCost.toLocaleString("es-CO")}${extraDesc ? ` - ${extraDesc}` : ""}]`;
        finalObs = finalObs ? `${tag} ${finalObs}` : tag;
      }

      // El asesor puede ajustar unidades y valor unitario: el total se recalcula siempre.
      const qty = Math.max(Number(quantity) || 0, 1);
      const price = Number(unitPrice) || 0;
      const newTotal = price * qty + (Number(extraCost) || 0) + chargesTotal;

      // Only update production-spec fields for wholesale orders (they go through producción).
      // Retail orders are sold from finished stock and shouldn't overwrite these specs.
      const isMayor = order.sale_type === "mayor";
      const { error } = await supabase
        .from("orders")
        .update({
          quantity: qty,
          unit_price: price || null,
          personalization: personalization || null,
          observations: finalObs || null,
          delivery_date: deliveryDate || null,
          total_amount: newTotal,
          ...(isMayor && order.brand === "magical" ? { gel_color: gelColor || null } : {}),
          ...(isMayor ? { ink_color: inkColor || null } : {}),
          ...(isMayor && order.brand === "sweatspot" ? { silicone_color: siliconeColor || null } : {}),
        })
        .eq("id", order.id);

      if (error) throw error;

      // Propagar cambios al pedido de producción vinculado (solo aplica a mayoreo)
      if (isMayor) {
        const { error: prodErr } = await supabase
          .from("production_orders")
          .update({
            quantity: qty,
            ink_color: inkColor || null,
            observations: finalObs || null,
            ...(order.brand === "magical" ? { gel_color: gelColor || null } : {}),
            ...(order.brand === "sweatspot" ? { silicone_color: siliconeColor || null } : {}),
            ...((order as any).glitter_color ? { glitter_color: (order as any).glitter_color } : {}),
          })
          .eq("order_id", order.id);
        if (prodErr) console.warn("No se pudo sincronizar con producción:", prodErr.message);

        // Sincronizar unidades de la tarea de cuerpos si existe y aún no se ha completado
        const { error: bodyErr } = await supabase
          .from("body_production_tasks")
          .update({ unidades: qty })
          .eq("order_id", order.id)
          .neq("status", "finalizado");
        if (bodyErr) console.warn("No se pudo sincronizar cuerpos:", bodyErr.message);
      }

      // Notify production so they see the updated specs
      await supabase.from("notifications").insert({
        target_role: "produccion",
        title: "Pedido actualizado por asesor",
        message: `${order.advisor_name} modificó el pedido de ${order.client_name} (${order.product}): ${qty} uds · $${newTotal.toLocaleString("es-CO")}. Revisa cantidades, colores y observaciones antes de continuar.`,
        type: "info",
        reference_id: order.id,
      });

      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["production_orders"] });
      toast.success("Pedido actualizado", {
        description: "Se notificó al equipo de producción de los cambios.",
      });
      setOpen(false);
    } catch (err: any) {
      toast.error("Error al actualizar", { description: err.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="w-full">
          <Pencil className="h-3.5 w-3.5 mr-1" /> {label || "Ver / Editar detalles"}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Detalles del pedido {order.order_code ? `${order.order_code} ` : ""}— {order.client_name}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Read-only summary */}
          <div className="bg-muted/50 rounded-lg p-3 text-sm space-y-1">
            <p><strong>Producto:</strong> {order.product} — {order.quantity} uds</p>
            <p><strong>Marca:</strong> {order.brand === "magical" ? "Magical Warmers" : "Sweatspot"}</p>
            <p><strong>Tipo:</strong> {order.sale_type === "mayor" ? "Al por mayor" : "Al por menor"}</p>
            <p><strong>Etapa actual:</strong> {PRODUCTION_STATUS_LABELS[order.production_status] || order.production_status}</p>
          </div>

          {!isLocked && order.sale_type === "mayor" && !order.logo_url && ((order as any).logo_count ?? 0) === 0 && (
            <AddLogoToOrder order={order} onDone={() => setOpen(false)} />
          )}

          {isLocked && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800 flex gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              Este pedido ya fue {order.production_status}. No se puede editar. Para cualquier ajuste contacta a logística o administración.
            </div>
          )}

          <fieldset disabled={isLocked || saving} className="space-y-4 disabled:opacity-60">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Unidades</Label>
                <Input
                  type="number"
                  min={1}
                  value={quantity || ""}
                  onChange={(e) => setQuantity(Number(e.target.value) || 0)}
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {[1, 5, 10, 25].map((n) => (
                    <Button
                      key={n}
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      onClick={() => setQuantity((q) => (Number(q) || 0) + n)}
                    >
                      +{n}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => setQuantity(Number(order.quantity) || 1)}
                  >
                    Reiniciar
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Original: {order.quantity} uds
                  {quantity !== Number(order.quantity) && (
                    <> · {quantity > Number(order.quantity) ? "+" : ""}{quantity - Number(order.quantity)}</>
                  )}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Valor unitario ($)</Label>
                <Input
                  type="number"
                  min={0}
                  value={unitPrice || ""}
                  onChange={(e) => setUnitPrice(Number(e.target.value) || 0)}
                  placeholder="0"
                />
                {!hasStoredUnitPrice && (
                  <p className="text-[11px] text-amber-700">
                    Este pedido no tenía valor unitario guardado. Se estimó en $
                    {derivedUnitPrice.toLocaleString("es-CO")} a partir del total; verifícalo antes de guardar.
                  </p>
                )}
              </div>
            </div>

            {order.sale_type === "mayor" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  {order.brand === "magical" && (
                    <div className="space-y-1.5">
                      <Label>Color de gel</Label>
                      <Select value={gelColor} onValueChange={setGelColor}>
                        <SelectTrigger><SelectValue placeholder="Seleccionar" /></SelectTrigger>
                        <SelectContent>
                          {COLOR_OPTIONS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label>Color de tinta</Label>
                    <Select value={inkColor} onValueChange={setInkColor}>
                      <SelectTrigger><SelectValue placeholder="Seleccionar" /></SelectTrigger>
                      <SelectContent>
                        {COLOR_OPTIONS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {order.brand === "sweatspot" && (
                  <div className="space-y-1.5">
                    <Label>Color de silicona</Label>
                    <Input value={siliconeColor} onChange={(e) => setSiliconeColor(e.target.value)} placeholder="Ej: Negro" />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label>Personalización (escarcha, doble tinta, etc.)</Label>
                  <Textarea
                    value={personalization}
                    onChange={(e) => setPersonalization(e.target.value)}
                    placeholder="Ej: Escarcha plateada, doble tinta azul + blanco"
                    rows={2}
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Costo adicional / incremento ($)</Label>
                <Input
                  type="number"
                  min={0}
                  value={extraCost || ""}
                  onChange={(e) => setExtraCost(Number(e.target.value) || 0)}
                  placeholder="0"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {[10000, 20000, 50000, 100000].map((n) => (
                    <Button
                      key={n}
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      onClick={() => setExtraCost((v) => (Number(v) || 0) + n)}
                    >
                      +${(n / 1000).toLocaleString("es-CO")}k
                    </Button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => setExtraCost(0)}
                  >
                    Limpiar
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Concepto del costo</Label>
                <Input
                  value={extraDesc}
                  onChange={(e) => setExtraDesc(e.target.value)}
                  placeholder="Ej: Escarcha"
                />
              </div>
            </div>

            <OrderChargesEditor orderId={order.id} disabled={isLocked || saving} />

            <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1">
              <p className="text-muted-foreground">
                Total anterior: ${(Number(order.total_amount) || 0).toLocaleString("es-CO")}
              </p>
              <p className="font-semibold text-sm">
                Nuevo total: ${newTotalPreview.toLocaleString("es-CO")}
              </p>
              <p className="text-muted-foreground">
                {quantity || 0} uds × ${(unitPrice || 0).toLocaleString("es-CO")}
                {extraCost > 0 ? ` + $${extraCost.toLocaleString("es-CO")}` : ""}
                {chargesTotal > 0 ? ` + $${chargesTotal.toLocaleString("es-CO")} en cargos` : ""}
                {newTotalPreview !== (Number(order.total_amount) || 0) && (
                  <> · Diferencia: {newTotalPreview > (Number(order.total_amount) || 0) ? "+" : "-"}$
                    {Math.abs(newTotalPreview - (Number(order.total_amount) || 0)).toLocaleString("es-CO")}</>
                )}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Fecha de entrega</Label>
              <Input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label>Observaciones</Label>
              <Textarea
                value={observations}
                onChange={(e) => setObservations(e.target.value)}
                placeholder="Notas adicionales para producción"
                rows={3}
              />
            </div>
          </fieldset>

          <OrderChangeLogPanel orderId={order.id} />

          {!isLocked && (
            <Button className="w-full" onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
              Guardar cambios
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}


export interface StampingLineStatus {
  sizePhotoUrl: string | null;
  sizeStatus: string;
  inkgelPhotoUrl: string | null;
  inkgelStatus: string;
}

function stampLabel(photoUrl: string | null, status: string) {
  if (status === "aprobado" || status === "finalizado")
    return { text: "Aprobada", className: "bg-emerald-100 text-emerald-800 border-emerald-200" };
  if (status === "rechazado")
    return { text: "Rechazada", className: "bg-red-100 text-red-800 border-red-200" };
  if (photoUrl) return { text: "Esperando tu aprobación", className: "bg-amber-100 text-amber-800 border-amber-200" };
  return { text: "Foto pendiente", className: "bg-muted text-muted-foreground" };
}

function StampingByProduct({
  items,
  stampingMap,
}: {
  items: Array<{ id: string; product: string; quantity: number; gel_color?: string | null; ink_color?: string | null; order_code?: string | null }>;
  stampingMap: Map<string, StampingLineStatus>;
}) {
  const rows = items
    .map((it) => ({ item: it, st: stampingMap.get(it.id) }))
    .filter((r) => !!r.st) as Array<{ item: (typeof items)[number]; st: StampingLineStatus }>;

  if (rows.length === 0) return null;
  const anyActivity = rows.some((r) => r.st.sizePhotoUrl || r.st.inkgelPhotoUrl || r.st.sizeStatus !== "pendiente");
  if (!anyActivity) return null;

  return (
    <div className="rounded-lg border p-3 space-y-2">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Camera className="h-4 w-4 text-primary" />
        Estampación por producto ({rows.length})
      </div>
      <div className="space-y-2">
        {rows.map(({ item, st }, idx) => {
          const size = stampLabel(st.sizePhotoUrl, st.sizeStatus);
          const inkgel = stampLabel(st.inkgelPhotoUrl, st.inkgelStatus);
          const variant = [item.product, item.gel_color ? `Gel ${item.gel_color}` : null, item.ink_color ? `Tinta ${item.ink_color}` : null]
            .filter(Boolean)
            .join(" · ");
          return (
            <div key={item.id} className="rounded-md border p-2 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="text-[10px] whitespace-nowrap">
                  Producto {idx + 1} de {rows.length}
                </Badge>
                <OrderCodeBadge code={item.order_code ?? null} compact />
                <span className="text-xs text-muted-foreground truncate">{variant} · {item.quantity} uds</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${size.className}`}>
                  Tamaño: {size.text}
                </Badge>
                <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${inkgel.className}`}>
                  Tinta/gel: {inkgel.text}
                </Badge>
                {st.sizePhotoUrl && (
                  <a href={st.sizePhotoUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] underline text-primary">
                    Ver foto tamaño
                  </a>
                )}
                {st.inkgelPhotoUrl && (
                  <a href={st.inkgelPhotoUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] underline text-primary">
                    Ver foto tinta/gel
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
