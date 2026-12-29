import { VerifyAuthChallengeResponseTriggerHandler } from 'aws-lambda'
import fetch from 'node-fetch'
import { usePasscode } from './passcodes'

// The teacher portal's one use answers for "Sign in devices" start with this.
// An emailed passcode is digits only, so the two can not be confused.
const DEVICE_GRANT = /^dsg_[\w-]{40,}$/

// Cognito gives a trigger five seconds in total.
const PORTAL_TIMEOUT = 3500

export const handler: VerifyAuthChallengeResponseTriggerHandler = async (
  event
) => {
  const answer = (event.request.challengeAnswer as unknown as string) || ''

  // Never log a passcode or an answer: whoever reads the log could sign in.
  if (DEVICE_GRANT.test(answer)) {
    event.response.answerCorrect = await isDeviceGrant(userIdOf(event.request.userAttributes), answer)
    console.log(`verifyAuthChallenge device sign-in for ${event.userName}: answerCorrect=${event.response.answerCorrect}`)
    return event
  }

  event.response.answerCorrect =
    (await usePasscode(event.userPoolId, event.userName, answer)) === 'ok'
  console.log(`verifyAuthChallenge passcode for ${event.userName}: answerCorrect=${event.response.answerCorrect}`)
  return event
}

// The same order the portal and the app use to name an account.
function userIdOf(attributes: { [key: string]: string }): string {
  return attributes['preferred_username'] || attributes['custom:preferred_username'] || attributes['sub'] || ''
}

// Asks the teacher portal whether it issued this answer for this account.
// Asking uses the answer up. No answer from the portal means no.
async function isDeviceGrant(userId: string, answer: string): Promise<boolean> {
  const url = process.env.DEVICE_SIGN_IN_VERIFY_URL
  const secret = process.env.DEVICE_SIGN_IN_SECRET
  if (!url || !secret || !userId) {
    console.error('verifyAuthChallenge device sign-in is not configured')
    return false
  }
  let timer: NodeJS.Timeout | undefined
  try {
    const response = await Promise.race([
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({ user_id: userId, answer }),
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('the portal did not answer in time')), PORTAL_TIMEOUT)
      }),
    ])
    if (!response.ok) {
      console.error(`verifyAuthChallenge device sign-in: the portal answered ${response.status}`)
      return false
    }
    const result = (await response.json()) as { valid?: unknown }
    return result.valid === true
  } catch (e) {
    console.error(`verifyAuthChallenge device sign-in: ${(e as Error).message}`)
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}
