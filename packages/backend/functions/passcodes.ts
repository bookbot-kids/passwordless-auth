import { CognitoIdentityServiceProvider } from 'aws-sdk'

const cisp = new CognitoIdentityServiceProvider()

// Emailed passcodes: read, checked and used up in one place, for both the
// Cognito trigger (verifyAuthChallenge) and the API route (verify).

// Wrong answers one passcode survives. Cognito itself only stops three per
// session, and anyone can start a new session, so without this a six digit
// code can be guessed for as long as it is valid.
export const MAX_WRONG_ANSWERS = 10

interface Challenge {
  code: string
  timestamp: number
  wrongAnswers: number
}

// custom:authChallenge is `code,timestamp;code,timestamp,wrongAnswers;...`
export const parseChallenges = (value: string): Challenge[] =>
  value
    .split(';')
    .map((item) => {
      const [code, timestamp, wrongAnswers] = item.split(',')
      return { code, timestamp: Number(timestamp), wrongAnswers: Number(wrongAnswers || 0) }
    })
    .filter(({ code, timestamp }) => !!code && timestamp > 0)

export const formatChallenges = (challenges: Challenge[]): string =>
  challenges
    .map(({ code, timestamp, wrongAnswers }) =>
      wrongAnswers ? `${code},${timestamp},${wrongAnswers}` : `${code},${timestamp}`
    )
    .join(';')

// Checks against the passcodes as they are now, not as they were when the
// challenge was created. Otherwise a guesser who starts many sessions first
// has a copy of the list in each that no used or burnt code ever leaves.
export async function usePasscode(
  userPoolId: string,
  username: string,
  answer: string
): Promise<'ok' | 'invalid' | 'expired' | 'none'> {
  const PASSCODE_TIMEOUT = parseInt(process.env.PASSCODE_TIMEOUT || '180000')
  const resp = await cisp
    .adminGetUser({ UserPoolId: userPoolId, Username: username })
    .promise()
  const stored =
    resp.UserAttributes?.find((a) => a.Name === 'custom:authChallenge')?.Value || ''
  const all = parseChallenges(stored)
  const live = all.filter(({ timestamp }) => Date.now() <= timestamp + PASSCODE_TIMEOUT)
  if (!live.length) {
    if (all.some(({ code }) => code === answer)) return 'expired'
    return all.length ? 'invalid' : 'none'
  }

  const matched = live.find(({ code }) => code === answer)
  const next = matched
    ? live.filter((item) => item !== matched)
    : live
        .map((item) => ({ ...item, wrongAnswers: item.wrongAnswers + 1 }))
        .filter(({ wrongAnswers }) => wrongAnswers < MAX_WRONG_ANSWERS)
  if (!matched && next.length < live.length) {
    console.warn(`too many wrong answers for ${username}: ${live.length - next.length} passcode(s) cancelled`)
  }

  try {
    await cisp
      .adminUpdateUserAttributes({
        UserAttributes: [
          { Name: 'custom:authChallenge', Value: formatChallenges(next) },
        ],
        UserPoolId: userPoolId,
        Username: username,
      })
      .promise()
  } catch (e) {
    // The answer is still right or wrong. Do not refuse a good one over this.
    console.error(`could not update passcodes for ${username}`, (e as Error).name)
  }
  if (matched) return 'ok'
  return all.some(({ code }) => code === answer) ? 'expired' : 'invalid'
}
