ALTER POLICY "Authenticated can view gallery"
ON public.product_gallery
TO authenticated
USING ((select public.is_staff((select auth.uid()))));