const mockGetUser = jest.fn()
const mockUpdate = jest.fn()
const mockFetch = jest.fn()

jest.mock('aws-sdk', () => ({
  CognitoIdentityServiceProvider: jest.fn(() => ({
    adminGetUser: (input: unknown) => ({ promise: () => mockGetUser(input) }),
    adminUpdateUserAttributes: (input: unknown) => ({ promise: () => mockUpdate(input) }),
  })),
}))
jest.mock('node-fetch', () => ({ __esModule: true, default: (...args: unknown[]) => mockFetch(...args) }))

import { MAX_WRONG_ANSWERS } from '../functions/passcodes'
import { handler as verify } from '../functions/verify'
import { handler } from '../functions/verifyAuthChallenge'

const NOW = 1_800_000_000_000
const GRANT = `dsg_${'a'.repeat(43)}`
let stored = ''
let output: string[] = []

const attempt = async (answer: string, attributes: Record<string, string> = { preferred_username: 'teacher-1', sub: 'sub-1' }) => {
  const event = {
    userPoolId: 'pool',
    userName: 'cognito-name',
    request: { challengeAnswer: answer, privateChallengeParameters: { challenge: stored }, userAttributes: attributes },
    response: {},
  }
  await (handler as any)(event)
  return (event.response as { answerCorrect?: boolean }).answerCorrect
}

beforeEach(() => {
  process.env.PASSCODE_TIMEOUT = '1800000'
  process.env.DEVICE_SIGN_IN_VERIFY_URL = 'https://portal.example/api/device-sign-in/verify'
  process.env.DEVICE_SIGN_IN_SECRET = 'shared-secret-shared-secret-shared-secret'
  jest.spyOn(Date, 'now').mockReturnValue(NOW)
  output = []
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...args: unknown[]) => { output.push(args.join(' ')) })
  }
  mockFetch.mockReset()
  mockGetUser.mockReset().mockImplementation(async () => ({ UserAttributes: [{ Name: 'custom:authChallenge', Value: stored }] }))
  mockUpdate.mockReset().mockImplementation(async (input: any) => { stored = input.UserAttributes[0].Value })
})
afterEach(() => jest.restoreAllMocks())

describe('emailed passcodes', () => {
  test('a right one works once and leaves the others', async () => {
    stored = `111111,${NOW - 1000};222222,${NOW - 500}`
    expect(await attempt('111111')).toBe(true)
    expect(stored).toBe(`222222,${NOW - 500}`)
    expect(await attempt('111111')).toBe(false)
    expect(await attempt('222222')).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  test('an expired one does not work', async () => {
    stored = `111111,${NOW - 1800001}`
    expect(await attempt('111111')).toBe(false)
  })

  test.each(['', ',', 'undefined', ',,'])('an empty list accepts nothing: %p', async (value) => {
    stored = value
    for (const answer of ['', 'undefined', 'NaN', '000000']) expect(await attempt(answer)).toBe(false)
  })

  test('is cancelled after too many wrong answers, across sessions', async () => {
    stored = `111111,${NOW}`
    for (let i = 0; i < MAX_WRONG_ANSWERS - 1; i++) expect(await attempt('999999')).toBe(false)
    expect(stored).toBe(`111111,${NOW},${MAX_WRONG_ANSWERS - 1}`)
    expect(await attempt('999999')).toBe(false)
    expect(stored).toBe('')
    expect(await attempt('111111')).toBe(false)
  })

  test('still works after a few mistypes', async () => {
    stored = `111111,${NOW}`
    await attempt('111112')
    await attempt('111113')
    expect(await attempt('111111')).toBe(true)
  })

  test('does not trust the copy Cognito took when the session began', async () => {
    const event = {
      userPoolId: 'pool', userName: 'n', response: {} as { answerCorrect?: boolean },
      request: { challengeAnswer: '111111', privateChallengeParameters: { challenge: `111111,${NOW}` }, userAttributes: {} },
    }
    stored = ''
    await (handler as any)(event)
    expect(event.response.answerCorrect).toBe(false)
  })

  test('a failed clean-up does not refuse a right one', async () => {
    stored = `111111,${NOW}`
    mockUpdate.mockRejectedValue(new Error('throttled'))
    expect(await attempt('111111')).toBe(true)
  })
})

describe('device sign-in', () => {
  const answer = (body: unknown, ok = true, status = 200) =>
    mockFetch.mockResolvedValue({ ok, status, json: async () => body })

  test('asks the portal, for the account being signed in', async () => {
    answer({ valid: true })
    expect(await attempt(GRANT)).toBe(true)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://portal.example/api/device-sign-in/verify')
    expect(init.headers.Authorization).toBe('Bearer shared-secret-shared-secret-shared-secret')
    expect(JSON.parse(init.body)).toEqual({ user_id: 'teacher-1', answer: GRANT })
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  test('only an exact yes is a yes', async () => {
    for (const body of [{ valid: false }, { valid: 'true' }, { valid: 1 }, {}]) {
      answer(body)
      expect(await attempt(GRANT)).toBe(false)
    }
    answer({ valid: true }, false, 503)
    expect(await attempt(GRANT)).toBe(false)
    mockFetch.mockRejectedValue(new Error('down'))
    expect(await attempt(GRANT)).toBe(false)
  })

  test('is refused when it is not configured, and passcodes still work', async () => {
    process.env.DEVICE_SIGN_IN_SECRET = ''
    expect(await attempt(GRANT)).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
    stored = `111111,${NOW}`
    expect(await attempt('111111')).toBe(true)
  })

  test('gives up before Cognito does', async () => {
    jest.useFakeTimers()
    mockFetch.mockReturnValue(new Promise(() => undefined))
    const pending = attempt(GRANT)
    jest.advanceTimersByTime(3500)
    expect(await pending).toBe(false)
    jest.useRealTimers()
  })
})

describe('the verify route shares the same count', () => {
  const post = async (passcode: string) => {
    const result = await (verify as any)({ body: JSON.stringify({ email: 'A@Example.com', passcode, code: 'function-code' }) })
    return [result.statusCode, JSON.parse(result.body).message]
  }
  beforeEach(() => { process.env.AUTHENTICATION_CODE = 'function-code' })

  test('says which way it failed, and uses a right one up', async () => {
    expect(await post('111111')).toEqual([401, 'No authentication found for a@example.com'])
    stored = `111111,${NOW - 1800001}`
    expect(await post('111111')).toEqual([401, 'Passcode is expired for a@example.com'])
    stored = `111111,${NOW}`
    expect(await post('222222')).toEqual([401, 'Passcode is invalid for a@example.com'])
    expect(await post('111111')).toEqual([200, 'success'])
    expect(stored).toBe('')
  })

  test('wrong answers here and in Cognito add up', async () => {
    stored = `111111,${NOW}`
    for (let i = 0; i < MAX_WRONG_ANSWERS / 2; i++) { await post('999999'); await attempt('999999') }
    expect(await attempt('111111')).toBe(false)
    expect((await post('111111'))[0]).toBe(401)
  })
})

test('no passcode, answer or secret reaches the log', async () => {
  stored = `111111,${NOW};222222,${NOW}`
  await attempt('333333')
  await attempt('111111')
  mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ valid: true }) })
  await attempt(GRANT)
  const text = output.join('\n')
  expect(text).not.toBe('')
  for (const secret of ['111111', '222222', '333333', GRANT, 'shared-secret']) expect(text).not.toContain(secret)
})
