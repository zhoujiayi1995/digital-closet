import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { sanitizeNextPath, buildLoginRedirectUrl, classifyAuthError } = await vite.ssrLoadModule(
  '/src/lib/authRedirect.ts',
)

after(async () => {
  await vite.close()
})

test('sanitizeNextPath accepts safe relative paths and rejects unsafe or auth paths', () => {
  assert.equal(sanitizeNextPath('/'), '/')
  assert.equal(sanitizeNextPath('/wardrobe'), '/wardrobe')
  assert.equal(sanitizeNextPath('/canvas?id=42#top'), '/canvas?id=42#top')
  assert.equal(sanitizeNextPath('  /stats  '), '/stats')

  assert.equal(sanitizeNextPath(null), null)
  assert.equal(sanitizeNextPath(undefined), null)
  assert.equal(sanitizeNextPath(''), null)
  assert.equal(sanitizeNextPath('//evil.com'), null)
  assert.equal(sanitizeNextPath('https://evil.com/wardrobe'), null)
  assert.equal(sanitizeNextPath('/\\evil.com'), null)
  assert.equal(sanitizeNextPath('/wardrobe\nfoo'), null)
  assert.equal(sanitizeNextPath('/login'), null)
  assert.equal(sanitizeNextPath('/login?reason=expired'), null)
  assert.equal(sanitizeNextPath('/register'), null)
  assert.equal(sanitizeNextPath('/register?next=/'), null)
  assert.equal(sanitizeNextPath('/forgot-password'), null)
  assert.equal(sanitizeNextPath('/reset-password?token=abc'), null)
})

test('buildLoginRedirectUrl encodes reason and non-root next path', () => {
  assert.equal(buildLoginRedirectUrl({ expired: false, currentPath: '/' }), '/login')
  assert.equal(buildLoginRedirectUrl({ expired: false, currentPath: '/login' }), '/login')
  assert.equal(buildLoginRedirectUrl({ expired: false, currentPath: '/wardrobe' }), '/login?next=%2Fwardrobe')
  assert.equal(buildLoginRedirectUrl({ expired: true, currentPath: '/' }), '/login?reason=expired')
  assert.equal(
    buildLoginRedirectUrl({ expired: true, currentPath: '/canvas?id=42' }),
    '/login?reason=expired&next=%2Fcanvas%3Fid%3D42',
  )
  assert.equal(
    buildLoginRedirectUrl({ expired: true, currentPath: 'https://evil.com' }),
    '/login?reason=expired',
  )
})

test('classifyAuthError distinguishes network, rate limit, server, field, reset, and change-password errors', () => {
  assert.deepEqual(classifyAuthError(new Error('network down'), 'login'), {
    field: '',
    message: '无法连接服务器，请检查网络后重试',
  })
  assert.deepEqual(classifyAuthError({ response: { status: 429 } }, 'login'), {
    field: '',
    message: '尝试次数过多，请约 1 分钟后再试',
  })
  assert.deepEqual(
    classifyAuthError({ response: { status: 400, data: { error: { code: 'RATE_LIMITED' } } } }, 'register'),
    {
      field: '',
      message: '尝试次数过多，请约 1 分钟后再试',
    },
  )
  assert.deepEqual(classifyAuthError({ response: { status: 500 } }, 'login'), {
    field: '',
    message: '服务暂时不可用，请稍后再试',
  })
  assert.deepEqual(classifyAuthError({ response: { status: 502 } }, 'register'), {
    field: '',
    message: '服务暂时不可用，请稍后再试',
  })
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 503, data: { error: { code: 'PASSWORD_RESET_DISABLED' } } } },
      'forgot',
    ),
    {
      field: '',
      message: '当前站点未开启邮件重置密码，请联系站点管理员',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 400, data: { error: { code: 'RESET_TOKEN_INVALID' } } } },
      'reset',
    ),
    {
      field: '',
      message: '重置链接无效或已过期，请重新申请',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 400, data: { error: { code: 'INVALID_CURRENT_PASSWORD' } } } },
      'change',
    ),
    {
      field: 'current_password',
      message: '当前密码不正确',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 400, data: { error: { code: 'PASSWORD_UNCHANGED' } } } },
      'change',
    ),
    {
      field: 'password',
      message: '新密码不能与当前密码相同',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 409, data: { error: { code: 'EMAIL_ALREADY_EXISTS' } } } },
      'register',
    ),
    {
      field: 'email',
      message: '该邮箱已注册，可直接去登录',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 422, data: { error: { details: [{ field: 'email' }] } } } },
      'login',
    ),
    {
      field: 'email',
      message: '邮箱地址无效，请检查用户名和域名',
    },
  )
  assert.deepEqual(
    classifyAuthError(
      { response: { status: 422, data: { error: { details: [{ field: 'new_password' }] } } } },
      'reset',
    ),
    {
      field: 'password',
      message: '密码需为 8 至 64 位，同时包含字母与数字',
    },
  )
  assert.deepEqual(
    classifyAuthError({ response: { status: 401, data: { error: { message: '邮箱或密码错误' } } } }, 'login'),
    {
      field: '',
      message: '邮箱或密码错误',
    },
  )
  assert.deepEqual(classifyAuthError({ response: { status: 401, data: {} } }, 'login'), {
    field: '',
    message: '登录失败，请检查账号密码',
  })
  assert.deepEqual(classifyAuthError({ response: { status: 400, data: {} } }, 'register'), {
    field: '',
    message: '注册失败，请稍后重试',
  })
})
