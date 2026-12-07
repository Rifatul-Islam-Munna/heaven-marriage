<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## EPS payments

All new connection and Premium payments use EPS hosted checkout. Existing ZiniPay
orders retain their original verification path.

Backend configuration loads environment variables first, then `.env`, then the
ignored `.env.eps.local`. Use `.env.eps.example` as the configuration template.
The supplied sandbox and live credentials are installed only in `.env.eps.local`.
The local mode remains demo until explicitly changed.

- `EPS_MODE=demo` selects `EPS_DEMO_USERNAME`, `EPS_DEMO_PASSWORD`,
  `EPS_DEMO_HASH_KEY`, `EPS_DEMO_MERCHANT_ID`, and `EPS_DEMO_STORE_ID`.
- `EPS_MODE=live` selects the corresponding five `EPS_LIVE_*` variables. Populate
  all five with production merchant credentials and restart the backend. A mode
  switch never falls back to credentials from the other environment.
- `FRONTEND_URL` and `BACKEND_URL` set browser return and API callback origins.
  Optional `EPS_FRONTEND_URL` and `EPS_BACKEND_URL` override these for payments.
  Live URLs must use public HTTPS. Demo accepts localhost for a browser running
  on the same computer; remote browsers need a public HTTPS staging URL or tunnel.
- Name, email and phone number are optional for connection and Premium checkout
  in both demo and live modes. Available profile values are sent to EPS; missing
  or blank values are sent as empty strings without blocking checkout.
- Keep sandbox and production databases separate. Demo payments can activate test
  member benefits but are excluded from the verified income report.

EPS redirects to `GET` or `POST /user/eps-payment-callback/:purpose/:orderId/:outcome`.
Our order binding is in the path so EPS can append its query string safely.
The server ignores the supplied payment status and outcome, verifies
the original merchant transaction with EPS, matches its reference and amount,
then atomically credits the member once. The browser result page polls the
authenticated order status and refreshes the member's account after settlement.

Reconciliation starts automatically with the backend, checks up to 25 due orders
per payment type, and retries with backoff from one minute to one hour. It recovers
payments even when the browser closes or a redirect is lost. Pending orders remain
eligible; failed EPS orders are rechecked for seven days and may still recover
through later callbacks or authenticated status checks. Refunded orders never
reactivate. Retain both credential sets to reconcile outstanding orders after a
mode switch. Newly created sandbox sessions can report `Cancel` while payable,
so provider failures receive a 15-minute grace period before local failure status.

Validation without an application build or lint:

```powershell
npm test -- --runInBand --testPathPatterns="eps|zinipay|admin-income|platform.integration|user.controller"
node scripts/verify-eps.cjs
node scripts/verify-eps.cjs --initialize
node scripts/verify-eps.cjs --live --auth-only
```

The network smoke test requires demo mode, creates an unpaid BDT 1 sandbox session,
and verifies the returned merchant reference and amount. It does not complete a
wallet/card payment. Complete a sandbox payment through the returned checkout URL
against the running application to verify the external browser return end to end.
The live auth-only command obtains a token without creating or charging a payment
and does not change the configured mode of the running application.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
