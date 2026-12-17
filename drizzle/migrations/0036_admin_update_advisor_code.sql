CREATE OR REPLACE FUNCTION public.admin_update_advisor_code(_user_id uuid, _code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_code text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Solo administradores pueden cambiar las siglas' USING ERRCODE = '42501';
  END IF;
  v_code := nullif(upper(trim(coalesce(_code, ''))), '');
  IF v_code IS NOT NULL AND v_code !~ '^[A-Z0-9]{1,4}$' THEN
    RAISE EXCEPTION 'Las siglas deben tener de 1 a 4 letras o números' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET advisor_code = v_code WHERE user_id = _user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usuario no encontrado' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_code;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_advisor_code(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_advisor_code(uuid, text) TO authenticated, service_role;