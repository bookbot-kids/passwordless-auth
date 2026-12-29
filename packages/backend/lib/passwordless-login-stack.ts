import * as cdk from '@aws-cdk/core'
import * as cg from '@aws-cdk/aws-cognito'
import * as iam from '@aws-cdk/aws-iam'
import * as apiGw from '@aws-cdk/aws-apigateway'
import { lambda } from './helpers'

export class PasswordlessAuthStack extends cdk.Stack {
  constructor(scope: cdk.Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props)
    const defaultFunctionTimeout = cdk.Duration.minutes(3)
    const postAuthentication = lambda(this, 'postAuthentication', {timeout: defaultFunctionTimeout})
    const verifyAuthChallenge = lambda(this, 'verifyAuthChallenge', { timeout: defaultFunctionTimeout })
      .addEnvironment('PASSCODE_TIMEOUT', process.env.PASSCODE_TIMEOUT)
      // "Sign in devices" in the teacher portal. Unset: that sign-in is refused, passcodes still work.
      .addEnvironment('DEVICE_SIGN_IN_VERIFY_URL', process.env.DEVICE_SIGN_IN_VERIFY_URL || '')
      .addEnvironment('DEVICE_SIGN_IN_SECRET', process.env.DEVICE_SIGN_IN_SECRET || '')

    // User Pool and client
    const userPool = new cg.UserPool(this, 'usersPool', {
      standardAttributes: { email: { required: true, mutable: true } },
      customAttributes: {
        authChallenge: new cg.StringAttribute({ mutable: true }),
        userId: new cg.StringAttribute({ mutable: true }),
        country: new cg.StringAttribute({ mutable: true }),
        ipAddress: new cg.StringAttribute({ mutable: true }),
      },
      passwordPolicy: {
        requireDigits: false,
        requireUppercase: false,
        requireSymbols: false,
      },
      accountRecovery: cg.AccountRecovery.NONE,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      lambdaTriggers: {
        preSignUp: lambda(this, 'preSignup', { timeout: defaultFunctionTimeout }),
        createAuthChallenge: lambda(this, 'createAuthChallenge', { timeout: defaultFunctionTimeout }),
        defineAuthChallenge: lambda(this, 'defineAuthChallenge', { timeout: defaultFunctionTimeout }),
        verifyAuthChallengeResponse: verifyAuthChallenge,
        postAuthentication,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    })

    postAuthentication.role?.attachInlinePolicy(
      new iam.Policy(this, 'allowConfirmingUser', {
        statements: [
          new iam.PolicyStatement({
            effect: iam.Effect.ALLOW,
            actions: [
              'cognito-idp:AdminUpdateUserAttributes',
              'cognito-idp:AdminListGroupsForUser', 
              'cognito-idp:AdminAddUserToGroup'
            ],
            resources: [userPool.userPoolArn],
          }),
        ],
      })
    )

    verifyAuthChallenge.role?.attachInlinePolicy(
      new iam.Policy(this, 'allowConsumingPasscode', {
        statements: [
          new iam.PolicyStatement({
            effect: iam.Effect.ALLOW,
            actions: [
              'cognito-idp:AdminGetUser',
              'cognito-idp:AdminUpdateUserAttributes',
            ],
            resources: [userPool.userPoolArn],
          }),
        ],
      })
    )

    const webClient = userPool.addClient('webAppClient', {
      authFlows: { custom: true },
    })

    // api gate way
    const api = new apiGw.RestApi(this, 'authApi', {
      endpointConfiguration: { types: [apiGw.EndpointType.REGIONAL] },
      defaultCorsPreflightOptions: { allowOrigins: ['*'] },
      deployOptions: { stageName: 'auth' },
    })

    // sign in function with passcode challenge
    const signIn = lambda(this, 'signIn', {timeout: defaultFunctionTimeout})
      .addEnvironment('SES_FROM_ADDRESS', process.env.SES_FROM_ADDRESS)
      .addEnvironment('BASE_URL', process.env.BASE_URL)
      .addEnvironment('USER_POOL_ID', userPool.userPoolId)
      .addEnvironment('AUTHENTICATION_CODE', process.env.AUTHENTICATION_CODE)
      .addEnvironment('FIREBASE_DYNAMIC_LINK_KEY', process.env.FIREBASE_DYNAMIC_LINK_KEY)
      .addEnvironment('FIREBASE_DYNAMIC_LINK_URL', process.env.FIREBASE_DYNAMIC_LINK_URL)
      .addEnvironment('ANDROID_PACKAGE_NAME', process.env.ANDROID_PACKAGE_NAME)
      .addEnvironment('IOS_APP_BUNDLE', process.env.IOS_APP_BUNDLE)
      .addEnvironment('IOS_APP_ID', process.env.IOS_APP_ID)
      .addEnvironment('APP_SUB_DOMAIN', process.env.APP_SUB_DOMAIN)
      .addEnvironment('ANDROID_ID_PACKAGE_NAME', process.env.ANDROID_ID_PACKAGE_NAME)
      .addEnvironment('IOS_ID_APP_BUNDLE', process.env.IOS_ID_APP_BUNDLE)
      .addEnvironment('ANDROID_SW_PACKAGE_NAME', process.env.ANDROID_SW_PACKAGE_NAME)
      .addEnvironment('IOS_SW_APP_BUNDLE', process.env.IOS_SW_APP_BUNDLE)
      .addEnvironment('IOS_ID_APP_ID', process.env.IOS_ID_APP_ID)
      .addEnvironment('APP_ID_SUB_DOMAIN', process.env.APP_ID_SUB_DOMAIN)
      .addEnvironment('APP_NAME', process.env.APP_NAME)
      .addEnvironment('ANDROID_REPORT_PACKAGE_NAME', process.env.ANDROID_REPORT_PACKAGE_NAME)
      .addEnvironment('IOS_REPORT_APP_BUNDLE', process.env.IOS_REPORT_APP_BUNDLE)
      .addEnvironment('IOS_REPORT_APP_ID', process.env.IOS_REPORT_APP_ID)
      .addEnvironment('APP_REPORT_SUB_DOMAIN', process.env.APP_REPORT_SUB_DOMAIN)
      .addEnvironment('REPORT_FIREBASE_DYNAMIC_LINK_KEY', process.env.REPORT_FIREBASE_DYNAMIC_LINK_KEY)
      .addEnvironment('REPORT_FIREBASE_DYNAMIC_LINK_URL', process.env.REPORT_FIREBASE_DYNAMIC_LINK_URL)
      .addEnvironment('REPORT_URL', process.env.REPORT_URL)
      .addEnvironment('REPORT_APP_NAME', process.env.REPORT_APP_NAME)
      .addEnvironment('WHATSAPP_APP_ID', process.env.WHATSAPP_APP_ID)
      .addEnvironment('WHATSAPP_APP_KEY', process.env.WHATSAPP_APP_KEY)
      .addEnvironment('WHATSAPP_TEMPLATE_NAME', process.env.WHATSAPP_TEMPLATE_NAME)
      .addEnvironment('BRANCHIO_EN_KEY', process.env.BRANCHIO_EN_KEY)
      .addEnvironment('BRANCHIO_ID_KEY', process.env.BRANCHIO_ID_KEY)
      .addEnvironment('BRANCHIO_SW_KEY', process.env.BRANCHIO_SW_KEY)
      .addEnvironment('BRANCHIO_REPORT_KEY', process.env.BRANCHIO_REPORT_KEY)
      .addEnvironment('BRANCHIO_EN_URL', process.env.BRANCHIO_EN_URL)
      .addEnvironment('BRANCHIO_ID_URL', process.env.BRANCHIO_ID_URL)
      .addEnvironment('BRANCHIO_SW_URL', process.env.BRANCHIO_SW_URL)
      .addEnvironment('BRANCHIO_REPORT_URL', process.env.BRANCHIO_REPORT_URL)
      .addEnvironment('BRANCHIO_DESKTOP_DEEPVIEW', process.env.BRANCHIO_DESKTOP_DEEPVIEW)

    signIn.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['ses:SendEmail'],
        resources: ['*'],
      })
    )
    signIn.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['cognito-idp:AdminUpdateUserAttributes', 'cognito-idp:AdminGetUser'],
        resources: [userPool.userPoolArn],
      })
    )

    const signInMethod = new apiGw.LambdaIntegration(signIn)
    const signInApiResource = api.root.addResource('signIn')
    signInApiResource.addMethod('POST', signInMethod)

    // send invite message
    const sendInviteMessage = lambda(this, 'sendInviteMessage', {timeout: defaultFunctionTimeout})
      .addEnvironment('SES_FROM_ADDRESS', process.env.SES_FROM_ADDRESS)
      .addEnvironment('AUTHENTICATION_CODE', process.env.AUTHENTICATION_CODE)
      .addEnvironment('WHATSAPP_APP_ID', process.env.WHATSAPP_APP_ID)
      .addEnvironment('WHATSAPP_APP_KEY', process.env.WHATSAPP_APP_KEY)
      .addEnvironment('WHATSAPP_INVITE_TEMPLATE_NAME', process.env.WHATSAPP_INVITE_TEMPLATE_NAME)

      sendInviteMessage.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['ses:SendEmail'],
        resources: ['*'],
      })
    )

    const sendInviteMessageMethod = new apiGw.LambdaIntegration(sendInviteMessage)
    const sendInviteMessageResource = api.root.addResource('sendInviteMessage')
    sendInviteMessageResource.addMethod('POST', sendInviteMessageMethod)

    // verify passcode challenge function
    const verifyPasscode = lambda(this, 'verify', {timeout: defaultFunctionTimeout})
      .addEnvironment('USER_POOL_ID', userPool.userPoolId)
      .addEnvironment('PASSCODE_TIMEOUT', process.env.PASSCODE_TIMEOUT)
      .addEnvironment('AUTHENTICATION_CODE', process.env.AUTHENTICATION_CODE)
    
    verifyPasscode.addToRolePolicy(
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminUpdateUserAttributes'],
          resources: [userPool.userPoolArn],
        })
    )

    const verifyPasscodeMethod = new apiGw.LambdaIntegration(verifyPasscode)
    const verifyPasscodeApiResource = api.root.addResource('verify')
    verifyPasscodeApiResource.addMethod('POST', verifyPasscodeMethod)  

    new cdk.CfnOutput(this, 'userPoolId', {
      value: userPool.userPoolId,
    })

    new cdk.CfnOutput(this, 'clientId', {
      value: webClient.userPoolClientId,
    })
  }
}
