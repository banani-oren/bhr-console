import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { target_user_id } = await req.json()
    if (!target_user_id || typeof target_user_id !== 'string') {
      return new Response(
        JSON.stringify({ error: 'target_user_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!

    // Verify the caller is authenticated.
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: me, error: meErr } = await userClient.auth.getUser()
    if (meErr || !me?.user) {
      return new Response(
        JSON.stringify({ error: 'Invalid session' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Verify caller is an admin.
    const admin = createClient(supabaseUrl, serviceKey)
    const { data: callerProfile } = await admin
      .from('profiles')
      .select('role, status')
      .eq('id', me.user.id)
      .single()

    if (!callerProfile || callerProfile.role !== 'admin' || callerProfile.status !== 'active') {
      return new Response(
        JSON.stringify({ error: 'Admin role required' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Prevent impersonating yourself.
    if (me.user.id === target_user_id) {
      return new Response(
        JSON.stringify({ error: 'Cannot impersonate yourself' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Repair 54: an inactive (deactivated) user cannot be impersonated.
    const { data: targetProfile } = await admin
      .from('profiles')
      .select('status')
      .eq('id', target_user_id)
      .maybeSingle()
    if (targetProfile?.status === 'inactive') {
      return new Response(
        JSON.stringify({ error: 'משתמש לא פעיל', code: 'inactive' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Get the target user's email from auth.
    const { data: targetData, error: targetErr } = await admin.auth.admin.getUserById(target_user_id)
    if (targetErr || !targetData?.user?.email) {
      return new Response(
        JSON.stringify({ error: 'Target user not found or has no email' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Set password_set = true so the impersonation session bypasses
    // /set-password. The admin wants to see the app, not the password setup
    // form. A failed update is non-fatal — at worst the admin lands on
    // /set-password, which is recoverable.
    const { error: pwSetErr } = await admin
      .from('profiles')
      .update({ password_set: true })
      .eq('id', target_user_id)
    if (pwSetErr) {
      console.warn('could not set password_set before impersonation', pwSetErr)
    }

    // Generate a one-time magic link for the target user.
    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: targetData.user.email,
      options: {
        redirectTo: 'https://bhr-console-banani-orens-projects.vercel.app/',
      },
    })

    if (linkErr || !linkData?.properties?.action_link) {
      return new Response(
        JSON.stringify({ error: `Failed to generate link: ${linkErr?.message ?? 'unknown'}` }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    return new Response(
      JSON.stringify({ url: linkData.properties.action_link }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error'
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }
})
