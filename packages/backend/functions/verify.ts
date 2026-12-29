import { APIGatewayProxyHandler } from 'aws-lambda'
import { usePasscode } from './passcodes'

const MESSAGES = {
  none: 'No authentication found',
  expired: 'Passcode is expired',
  invalid: 'Passcode is invalid',
}

export const handler: APIGatewayProxyHandler = async (event) => {
  try {
    const body = JSON.parse(event.body || '{}')
    var email = body['email']
    const challengeAnswer = body['passcode']
    const authCode = body['code']
    if (!authCode || process.env.AUTHENTICATION_CODE !== authCode) {
        return {
            statusCode: 401,
            body: JSON.stringify({
            message: 'Authentication code is invalid'
            })
        }
    }

    if(!email) {
        return {
            statusCode: 400,
            body: JSON.stringify({
            message: 'Missing email'
            })
        }
    }

    if(!challengeAnswer) {
        return {
            statusCode: 400,
            body: JSON.stringify({
            message: 'Missing passcode'
            })
        }
    }

    email = email.toLowerCase()

    const result = await usePasscode(process.env.USER_POOL_ID, email, String(challengeAnswer))
    if (result !== 'ok') {
      const errorMessage = MESSAGES[result]
      console.log(`validate failed  ${errorMessage}`);
      return {
        statusCode: 401,
        headers: {
        'Access-Control-Allow-Origin': '*',
        },
        body: JSON.stringify({
        message: `${errorMessage} for ${email}`,
        }),
      }
    }

    return {
      statusCode: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
      },
      body: JSON.stringify({
        message: `success`,
      }),
    }
    
  } catch (e) {
    console.error(e)
    return {
      statusCode: 400,
      headers: {
        'Access-Control-Allow-Origin': '*',
      },
      body: JSON.stringify({
        message: `Couldn't process the request. Please try after some time.`,
      }),
    }
  }
}
