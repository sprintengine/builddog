// Stands in for the companies that the agent CLIs sign in with, for
// container-logins.docker.test.ts. It answers under their names, on a Docker
// network that reaches nothing else, with made-up tokens numbered as it gives
// them out. A refresh token works once. Each request is one line of its log.

const { readFileSync } = require('node:fs')
const { createServer } = require('node:https')

let given = 0
const used = new Set()
const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (issuer) => {
  const now = Math.floor(Date.now() / 1000)
  const account = { chatgpt_account_id: 'acct-fake', chatgpt_user_id: 'user-fake', chatgpt_plan_type: 'pro' }
  const claims = { iss: issuer, aud: 'x', sub: 'user-fake', email: 'dev@example.com', iat: now, exp: now + 3600 }
  return `${base64({ alg: 'RS256', kid: 'k', typ: 'JWT' })}.${base64({ ...claims, n: given, 'https://api.openai.com/auth': account })}.c2ln`
}

function answer(host, path, body) {
  const base = `https://${host}`
  if (path.includes('.well-known'))
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth2/authorize`,
      token_endpoint: `${base}/oauth2/token`,
      device_authorization_endpoint: `${base}/oauth2/device/code`,
      userinfo_endpoint: `${base}/oauth2/userinfo`,
      jwks_uri: `${base}/jwks`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    }
  if (path.includes('jwks')) return { keys: [] }
  if (path.includes('deviceauth/usercode')) return { device_auth_id: 'da-fake', user_code: 'ABCD-12345', interval: '1' }
  if (path.includes('deviceauth/token'))
    return { authorization_code: 'ac-fake', code_challenge: 'cc', code_verifier: 'cv' }
  if (path.includes('revoke')) return {}
  if (path.includes('device') && !path.includes('token'))
    return {
      device_code: 'dc-fake',
      user_code: 'ABCD-1234',
      verification_uri: `${base}/device`,
      verification_uri_complete: `${base}/device?user_code=ABCD-1234`,
      expires_in: 600,
      interval: 1,
    }
  if (path.includes('token')) {
    const refresh = /"refresh_token"\s*:\s*"([^"]+)"/u.exec(body)?.[1] ?? new URLSearchParams(body).get('refresh_token')
    if (refresh && used.has(refresh)) return null
    if (refresh) used.add(refresh)
    given += 1
    return {
      access_token: jwt(base),
      refresh_token: `rt-${given}`,
      id_token: jwt(base),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: host.includes('claude') ? 'user:profile user:inference' : 'openid',
    }
  }
  if (path === '/api/oauth/profile')
    return {
      account: {
        uuid: '11111111-1111-4111-8111-111111111111',
        email: 'dev@example.com',
        full_name: 'Dev',
        display_name: 'Dev',
        created_at: '2026-01-01T00:00:00Z',
        has_claude_max: true,
        has_claude_pro: false,
      },
      organization: {
        uuid: '22222222-2222-4222-8222-222222222222',
        name: 'acme',
        organization_type: 'claude_max',
        rate_limit_tier: 'default_claude_max_5x',
        billing_type: 'stripe_subscription',
        has_extra_usage_enabled: false,
      },
    }
  if (path.includes('userinfo') || path.endsWith('/me') || path.includes('/user'))
    return { sub: 'user-fake', email: 'dev@example.com', userId: 'user-fake', name: 'Dev' }
  if (path.endsWith('/models'))
    return {
      object: 'list',
      data: [
        {
          id: 'fake-model',
          object: 'model',
          context_length: 100000,
          supports_reasoning: false,
          limit: { context: 100000, output: 1000 },
        },
      ],
      models: [],
    }
  return {}
}

createServer(
  { cert: readFileSync('/vendors/server.crt'), key: readFileSync('/vendors/server.key') },
  (request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      const host = (request.headers.host ?? '').split(':')[0]
      const path = (request.url ?? '').split('?')[0]
      // No model answers here, so a turn ends once its login was renewed. That is a 400, because
      // a 401 would make Claude Code renew the login once more.
      const said = path.startsWith('/v1/messages') ? null : answer(host, path, body)
      console.log(request.method, host, path, said ? 'ok' : 'refused')
      const text = JSON.stringify(
        said ?? { type: 'error', error: { type: 'invalid_request_error', message: 'made up' } },
      )
      const send = () => {
        response.writeHead(said ? 200 : 400, { 'content-type': 'application/json' })
        response.end(text)
      }
      // Codex's sign-in is approved after a while, as by a person, so that it is still there to be waited on.
      setTimeout(send, path.includes('deviceauth/token') ? 10_000 : 0)
    })
  },
).listen(443, '0.0.0.0', () => console.log('ready'))
