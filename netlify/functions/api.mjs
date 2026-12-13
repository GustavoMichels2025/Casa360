import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { neon } from '@neondatabase/serverless'
import { validate } from '../../public/model.js'
import { recoveryEmailConfigured, sendRecoveryEmail } from '../lib/password-recovery.mjs'
import { financialReport } from '../lib/financial-report.mjs'

const derive = promisify(scrypt)
const digest = value => createHash('sha256').update(value).digest('hex')
const cookie = 'HttpOnly; Secure; SameSite=Strict; Path=/'
const json = (value, status = 200, headers = {}) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store', ...headers }
})

export default async function handler(request, context) {
  try {
    const method = request.method
    const {origin,searchParams} = new URL(request.url)
    const action = searchParams.get('action')
    if (method !== 'GET' && request.headers.get('origin') !== origin)
      return json({ error: 'Origem inválida.' }, 403)
    if (!['GET', 'POST', 'PUT'].includes(method)) return json({}, 405)

    const sql = neon(process.env.CASA360_DATABASE_URL)
    const rawToken = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-casa360=([a-f0-9]{64})(?:;|$)/)?.[1]
    const token = rawToken && digest(rawToken)
    let body
    if (method !== 'GET' && action !== 'logout') {
      const raw = await request.text()
      if (Buffer.byteLength(raw) > 750000) return json({ error: 'Arquivo muito grande.' }, 413)
      try { body = JSON.parse(raw) } catch { return json({ error: 'JSON inválido.' }, 400) }
    }

    if (method === 'POST' && ['forgot-password','reset-password'].includes(action)) {
      const slot = Math.floor(Date.now() / 900000)
      const bucket = digest(action + ':' + (context.ip || 'unknown'))
      const [limit] = await sql`INSERT INTO casa360.attempts VALUES (${bucket}, ${slot}, 1)
        ON CONFLICT (bucket) DO UPDATE SET slot = excluded.slot, count =
        CASE WHEN attempts.slot = excluded.slot THEN least(attempts.count + 1, 1000) ELSE 1 END RETURNING count`
      if (limit.count > 10) return json({error:'Muitas tentativas. Aguarde 15 minutos.'},429)

      if (action === 'forgot-password') {
        if (!recoveryEmailConfigured())
          return json({error:'O envio de e-mails de recuperação está indisponível.'},503)
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
          return json({error:'Informe um e-mail válido.'},400)
        const resetToken = randomBytes(32).toString('hex')
        const [pending] = await sql`INSERT INTO casa360.password_resets(account_id, token_hash, expires_at)
          SELECT id, ${digest(resetToken)}, now() + interval '20 minutes' FROM casa360.accounts WHERE email = ${email}
          ON CONFLICT (account_id) DO UPDATE SET token_hash = excluded.token_hash,
            requested_at = now(), expires_at = excluded.expires_at
          WHERE password_resets.requested_at <= now() - interval '2 minutes'
          RETURNING account_id`
        if (pending) {
          const sending = sendRecoveryEmail(email, resetToken)
          if (typeof context.waitUntil === 'function') context.waitUntil(sending)
          else await sending
        }
        return json({})
      }

      const resetToken = body?.token
      const password = body?.password
      if (typeof resetToken !== 'string' || !/^[a-f0-9]{64}$/.test(resetToken))
        return json({error:'Link inválido ou vencido. Solicite um novo.'},400)
      if (typeof password !== 'string' || password.length < 12 || password.length > 128)
        return json({error:'Use uma senha de 12 a 128 caracteres.'},400)
      const salt = randomBytes(16).toString('hex')
      const hash = await derive(password,salt,64)
      const [reset] = await sql`SELECT casa360.complete_password_reset(
        ${digest(resetToken)}, ${salt + ':' + hash.toString('hex')}) AS changed`
      if (!reset?.changed) return json({error:'Link inválido ou vencido. Solicite um novo.'},400)
      return json({},200,{'Set-Cookie': `__Host-casa360=; Max-Age=0; ${cookie}`})
    }

    if (method === 'POST' && ['register', 'login'].includes(action)) {
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
      const password = body?.password
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
          typeof password !== 'string' || password.length < 12 || password.length > 128)
        return json({ error: 'Informe um e-mail válido e uma senha de 12 a 128 caracteres.' }, 400)

      const slot = Math.floor(Date.now() / 900000)
      const bucket = digest(context.ip || 'unknown')
      const [limit] = await sql`INSERT INTO casa360.attempts VALUES (${bucket}, ${slot}, 1)
        ON CONFLICT (bucket) DO UPDATE SET slot = excluded.slot, count =
        CASE WHEN attempts.slot = excluded.slot THEN least(attempts.count + 1, 1000) ELSE 1 END RETURNING count`
      if (limit.count > 30) return json({ error: 'Muitas tentativas. Aguarde 15 minutos.' }, 429)

      let account
      if (action === 'register') {
        const salt = randomBytes(16).toString('hex')
        const hash = await derive(password, salt, 64)
        ;[account] = await sql`INSERT INTO casa360.accounts(email,password_hash)
          VALUES (${email}, ${salt + ':' + hash.toString('hex')})
          ON CONFLICT (email) DO NOTHING RETURNING id`
        if (!account) return json({ error: 'Cadastro indisponível. Se já tiver conta, entre.' }, 409)
      } else {
        ;[account] = await sql`SELECT id,password_hash FROM casa360.accounts WHERE email = ${email}`
        const [salt, expected] = account?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
        const hash = await derive(password, salt, 64)
        if (!timingSafeEqual(hash, Buffer.from(expected, 'hex')) || !account)
          return json({ error: 'E-mail ou senha inválidos.' }, 401)
      }

      const session = randomBytes(32).toString('hex')
      await sql.transaction([
        sql`DELETE FROM casa360.sessions WHERE user_id = ${account.id} AND (expires_at <= now() OR token_hash = ${token ?? ''})`,
        sql`INSERT INTO casa360.sessions(token_hash,user_id,expires_at) VALUES (${digest(session)}, ${account.id}, now() + interval '7 days')`
      ])
      return json({ email }, 200, { 'Set-Cookie': `__Host-casa360=${session}; Max-Age=604800; ${cookie}` })
    }

    if (method === 'POST' && action === 'logout') {
      if (token) await sql`DELETE FROM casa360.sessions WHERE token_hash = ${token}`
      return json({}, 200, { 'Set-Cookie': `__Host-casa360=; Max-Age=0; ${cookie}` })
    }
    const summaryRequest = action === 'registration-summary' && method === 'GET'
    const reportRequest = action === 'report' && method === 'GET'
    if (!summaryRequest && !reportRequest && (action !== 'ledger' || !['GET', 'PUT'].includes(method))) return json({}, 404)
    if (!token) return json({}, 401)
    const [session] = await sql`SELECT s.user_id AS owner, a.email,
        EXISTS (SELECT 1 FROM casa360.indicator_admins ia WHERE ia.account_id = s.user_id) AS can_view_registrations
      FROM casa360.sessions s JOIN casa360.accounts a ON a.id = s.user_id
      WHERE s.token_hash = ${token} AND s.expires_at > now()`
    if (!session) return json({}, 401)
    if (summaryRequest) {
      if (!session.can_view_registrations) return json({ error: 'Acesso restrito.' }, 403)
      const [summary] = await sql`WITH local_day AS (
        SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS day
      )
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE created_at >= (day::timestamp AT TIME ZONE 'America/Sao_Paulo'))::int AS today,
        count(*) FILTER (WHERE created_at >= ((day - 6)::timestamp AT TIME ZONE 'America/Sao_Paulo'))::int AS week
      FROM casa360.accounts CROSS JOIN local_day`
      const page = Number(searchParams.get('page') ?? 1)
      const pageSize = 50
      if (!Number.isSafeInteger(page) || page < 1 || page > Math.max(1,Math.ceil(summary.total / pageSize)))
        return json({ error: 'Página de cadastros inválida.' }, 400)
      const contacts = await sql`SELECT email, created_at
        FROM casa360.accounts ORDER BY created_at DESC, id DESC
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`
      return json({ ...summary, contacts, page, pageSize })
    }
    const setOwner = sql`SELECT set_config('casa360.owner', ${session.owner}, true)`
    if (reportRequest) {
      const month = searchParams.get('month') ?? ''
      if (searchParams.get('scope') !== 'loan' && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return json({error:'Selecione um mês válido.'}, 400)
      const annual = searchParams.get('scope') === 'year'
      const loanMode = searchParams.get('scope') === 'loan'
      const custom = searchParams.get('custom') === '1'
      const details = loanMode || !custom || searchParams.get('details') === '1'
      const projection = !loanMode && (custom ? searchParams.get('projection') === '1' : !annual)
      if (!details && !projection) return json({error:'Selecione lançamentos ou projeção.'},400)
      const category = loanMode ? '' : searchParams.get('category') ?? ''
      const [, [ledger]] = await sql.transaction([
        setOwner,
        sql`SELECT data FROM casa360.ledger WHERE owner=${session.owner}`
      ])
      const data = ledger?.data ?? {entries:[],cards:[],categories:[]}
      if (category && category !== 'uncategorized' && !data.categories.some(item => item.id === category))
        return json({error:'Selecione uma categoria válida.'},400)
      const loan = loanMode ? data.entries.find(item => item.kind === 'Empréstimo' && item.id === searchParams.get('loan')) : null
      if (loanMode && !loan) return json({error:'Selecione um empréstimo válido.'},400)
      const pdf = await financialReport(data, loan?.date.slice(0,7) ?? month, {annual, details, projection, category, loan})
      const period = loan ? 'emprestimo' : annual ? month.slice(0,4) : month
      return new Response(pdf, {headers:{
        'Content-Type':'application/pdf',
        'Content-Disposition':`inline; filename="Casa360-${period}.pdf"`,
        'Cache-Control':'private, no-store',
        'X-Content-Type-Options':'nosniff'
      }})
    }
    if (method === 'GET') {
      const [, , [ledger]] = await sql.transaction([
        setOwner,
        sql`INSERT INTO casa360.ledger(owner) VALUES (${session.owner}) ON CONFLICT DO NOTHING`,
        sql`SELECT data,revision FROM casa360.ledger WHERE owner=${session.owner}`
      ])
      return json({ ...ledger, email: session.email, canViewRegistrations: session.can_view_registrations })
    }
    if (!Number.isInteger(body?.revision) || body.revision < 0 || !validate(body.data))
      return json({ error: 'Dados financeiros inválidos.' }, 400)
    const [, [saved]] = await sql.transaction([
      setOwner,
      sql`UPDATE casa360.ledger SET data=${JSON.stringify(body.data)}::jsonb, revision=revision+1
        WHERE owner=${session.owner} AND revision=${body.revision} RETURNING revision`
    ])
    return saved ? json(saved) : json({ error: 'A conta foi atualizada em outra sessão. Recarregue os dados.' }, 409)
  } catch {
    return json({ error: 'Serviço temporariamente indisponível.' }, 503)
  }
}
