CREATE OR REPLACE FUNCTION public.release_reservations_on_cancel()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  res record;
BEGIN
  IF COALESCE(NEW.production_status,'') NOT IN ('cancelado','cancelada') THEN
    RETURN NEW;
  END IF;
  IF COALESCE(OLD.production_status,'') IN ('cancelado','cancelada') THEN
    RETURN NEW;
  END IF;

  FOR res IN
    SELECT * FROM public.order_reservations WHERE order_id = NEW.id AND status = 'activa'
  LOOP
    -- area must be one allowed by inventory_movements_area_check ('inventarios' is not),
    -- same value the manual release (release_order_reservation) uses.
    INSERT INTO public.inventory_movements (
      stock_item_id, item_name, brand, category, quantity, direction, area,
      movement_kind, reason, order_id, recorded_by_name
    ) VALUES (
      res.stock_item_id, res.item_name, res.brand, res.category, res.quantity, 'retorno', 'asesor_comercial',
      'liberar_reserva', 'Liberación por cancelación del pedido ' || COALESCE(res.order_code,''),
      res.order_id, 'Sistema'
    );

    UPDATE public.order_reservations
       SET status = 'liberada',
           released_at = now(),
           released_by_name = 'Sistema (cancelación)',
           release_reason = 'Pedido cancelado'
     WHERE id = res.id;
  END LOOP;

  RETURN NEW;
END;
$function$;