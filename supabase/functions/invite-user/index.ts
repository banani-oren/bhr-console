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
    const { email, full_name, role } = await req.json()

    if (!email || !full_name) {
      return new Response(
        JSON.stringify({ error: 'email and full_name are required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const resendKey = Deno.env.get('RESEND_API_KEY')!

    const admin = createClient(supabaseUrl, serviceKey)

    // Repair 54: only an ACTIVE admin may invite (D4). Before this the function (verify_jwt=false) checked
    // no caller at all.
    const authHeader = req.headers.get('Authorization') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } })
    const { data: me } = authHeader.startsWith('Bearer ') ? await userClient.auth.getUser() : { data: null }
    if (!me?.user) {
      return new Response(
        JSON.stringify({ error: 'נדרשת התחברות', code: 'unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    const { data: caller } = await admin.from('profiles').select('role, status').eq('id', me.user.id).maybeSingle()
    if (!caller || caller.role !== 'admin' || caller.status !== 'active') {
      return new Response(
        JSON.stringify({ error: 'רק מנהל יכול להזמין משתמשים', code: 'forbidden' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Repair 54 (B.4): never a second profile for the same e-mail. An inactive one is reactivated instead.
    const { data: existing } = await admin
      .from('profiles')
      .select('id, status')
      .ilike('email', String(email).trim().replace(/[\\%_]/g, '\\$&'))
    const ex = (existing ?? [])[0]
    if (ex) {
      const inactive = ex.status === 'inactive'
      return new Response(
        JSON.stringify(inactive
          ? { error: 'קיים משתמש לא פעיל עם כתובת זו — ניתן להפעיל אותו מחדש מרשימת הלא פעילים.', code: 'inactive_user_exists', user_id: ex.id }
          : { error: 'קיים כבר משתמש עם כתובת זו.', code: 'user_exists', user_id: ex.id }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 1. Generate an invite link via Supabase Admin (creates user, does NOT send email).
    //    The invite link's redirect target is /set-password so the invitee is forced
    //    to choose a password BEFORE any app chrome renders — the frontend then
    //    signs them out and they must log in with email + password. This closes
    //    the "invite link = silent admin access" bypass.
    const siteUrl =
      Deno.env.get('PUBLIC_SITE_URL') ??
      Deno.env.get('VITE_SITE_URL') ??
      'https://app.banani-hr.com'
    const redirectTo = `${siteUrl}/set-password`
    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: 'invite',
      email,
      options: {
        data: { full_name, role: role || 'recruiter' },
        redirectTo,
      },
    })

    if (linkError) {
      return new Response(
        JSON.stringify({ error: linkError.message }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const userId = linkData.user?.id
    const actionLink = linkData.properties?.action_link

    if (!userId || !actionLink) {
      return new Response(
        JSON.stringify({ error: 'Failed to generate invite link' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // 2. Finalize the profile row. The handle_new_user trigger usually creates
    //    it on auth.users INSERT, but if the trigger fails (RLS, constraint
    //    violation, ON CONFLICT DO NOTHING swallowing an error, etc.) an UPDATE
    //    here would silently no-op and leave an orphan auth user with no
    //    profile — exactly the Noa bug. Use UPSERT so the row is guaranteed to
    //    land regardless of trigger state. Defense-in-depth.
    const { error: profileErr } = await admin
      .from('profiles')
      .upsert(
        {
          id: userId,
          full_name,
          email,
          role: role || 'recruiter',
          password_set: false,
          // Repair 85b: handle_new_user now creates every login inactive (public sign-up is off) — the invite activates it
          status: 'active',
        },
        { onConflict: 'id' },
      )
    if (profileErr) {
      // Surface the failure so the UI can show a real error rather than a
      // false-positive success. The auth user still exists; admin can retry.
      return new Response(
        JSON.stringify({ error: `profile upsert failed: ${profileErr.message}`, user_id: userId }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // 3. Send the invite email via Resend HTTP API
    const emailHtml = `
      <!DOCTYPE html>
      <html dir="rtl" lang="he">
      <body style="font-family: system-ui, -apple-system, sans-serif; background: #f9f5ff; padding: 40px 20px;">
        <div style="max-width: 560px; margin: 0 auto; background: white; border-radius: 12px; padding: 32px; border: 1px solid #e9d5ff;">
          <h1 style="color: #7c3aed; margin: 0 0 16px 0; font-size: 22px;">ברוכים הבאים ל-BHR Console</h1>
          <p style="color: #374151; font-size: 15px; line-height: 1.6;">שלום ${full_name},</p>
          <p style="color: #374151; font-size: 15px; line-height: 1.6;">הוזמנת להצטרף למערכת BHR Console. לחץ על הקישור הבא כדי להגדיר סיסמה ולהתחבר:</p>
          <div style="text-align: center; margin: 32px 0;">
            <a href="${actionLink}" style="display: inline-block; background: #7c3aed; color: white; padding: 12px 32px; border-radius: 8px; text-decoration: none; font-weight: 600;">הגדר סיסמה והתחבר</a>
          </div>
          <p style="color: #6b7280; font-size: 13px; line-height: 1.5;">אם הכפתור לא עובד, העתק את הקישור הבא לדפדפן:</p>
          <p style="color: #6b7280; font-size: 12px; word-break: break-all; direction: ltr; text-align: left;">${actionLink}</p>
          <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 32px 0;">
          <p style="color: #9ca3af; font-size: 12px;">BHR Console — מערכת ניהול פיננסי</p>
        </div>
      </body>
      </html>
    `

    // The user + profile are created before the email send. A send failure is
    // surfaced as a warning so the admin UI still advances (user appears in
    // /users and /team immediately) and the admin can fall back to the portal
    // link or a password-reset flow. Sender is on the verified banani-hr.com
    // Resend domain.
    const mailFrom = Deno.env.get('INVITE_FROM_EMAIL') ?? 'BHR Console <no-reply@banani-hr.com>'

    let emailSent = false
    let emailError: string | null = null
    let emailId: string | null = null

    try {
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: mailFrom,
          to: email,
          subject: 'הוזמנת להצטרף ל-BHR Console',
          html: emailHtml,
        }),
      })

      const resendData = await resendRes.json()
      if (resendRes.ok) {
        emailSent = true
        emailId = resendData.id ?? null
      } else {
        emailError = resendData?.message || resendData?.error || `HTTP ${resendRes.status}`
      }
    } catch (err) {
      emailError = err instanceof Error ? err.message : 'Unknown email send error'
    }

    return new Response(
      JSON.stringify({
        success: true,
        user_id: userId,
        email_sent: emailSent,
        email_id: emailId,
        email_warning: emailError,
        action_link: actionLink,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
